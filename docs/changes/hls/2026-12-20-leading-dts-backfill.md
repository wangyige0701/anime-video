# 分片首部缺失 dts 回填，避免解码时间线重叠与 Chrome 丢帧

- 日期：2026-12-20
- 模块：hls
- 类型：修复

## 背景

播放 HEVC 10-bit 动画时，每个分片边界附近出现卡顿、跳帧。服务端与前端改动的排查已排除代码回归，问题稳定复现于 HLS 分片在 Chrome MSE 中的解码时间线：

- 原逻辑在 `seek` 后对前两个缺失 dts 的视频包直接猜测：首包用 `pts - (video_reorder_span + 一帧)` 提前约 0.46s，第二包只前进 1 tick，第三包才恢复真实 dts（`start_pts`）。
- 这样每个分片首个样本的 `baseMediaDecodeTime` 比上一分片末帧早约 0.46s，`hls.js` 判定相邻分片视频解码时间线重叠并整体平移样本（还会因 PTS 顺序被破坏而截断平移），最终表现为大量丢帧与乱序；Chrome `media-internals` 出现：
  - `Dropping frame with timestamp ... earlier than the last rendered frame ...`
  - `presentation time of most recently processed random access point ... later than ... non-keyframe ...`
- 该问题与分片封装层的首部 dts 兜底策略有关，与播放器、前端构建及服务端近期改动无关。

## 改动

| 文件 | 改动 |
| --- | --- |
| `hls/src/hls_packet_timing.h`、`.cpp` | 新增纯函数 `hlsBackfillLeadingDts(first_known_dts, count, frame_step)`：已知首个有效 dts 锚点时，按帧步进向前回填首部缺失 dts；回推落到负数时在 `[0, anchor)` 内均匀分布，空间不足时退回连续 tick，避免负 dts 触发 mpegts muxer 整段偏移；加入溢出防护。 |
| `hls/src/Hls.cpp` | `generateSegment()` 新增首部 dts 等待阶段：`seek` 后暂存连续缺失 dts 的视频包（上限 32 包 / 64MiB），并暂存等待期间音频；遇到首个有效 dts 锚点后换算到输出流 time_base，回填并依次写出暂存视频/音频，再写锚点及后续包。分片结束、达到上限或整段没有锚点时退回 tracker 原有缺失 dts 兜底。同步把视频写入与 BSF/普通写入错误处理收敛到同一辅助逻辑，保持原有失败日志与首段字节级输出不变。 |
| `hls/AGENTS.md` | 更新 TS 时间戳约束、首部缺失 dts 回填规则与原生测试说明。 |
| `hls/test/unit/hls_packet_timing_test.cpp` | 新增 11 个 `HlsBackfillLeadingDts` 用例，覆盖空数量、单包、真实 mkv/open GOP 包序列、零/负步进、完整步进放不下时的均匀分配、近零锚点、极值不溢出、首段 `anchor=0` 兼容旧钳位行为、回填后锚点/正文单调且 `dts <= pts`。 |
| `hls/test/integration/hls_media_test.cpp` | 原有逐段校验增加相邻分片解码时间线连续性断言（后段首 dts 晚于前段末 dts 且间隔 ≤ 0.2s）；新增播放列表/图片轨道契约测试（media/master/image m3u8、fMP4 init、越界空返回）；新增 `flac-ass.mkv` 集成测试，覆盖 FLAC→AAC 实时转码、ASS→WebVTT（覆盖标签、`\N` 换行、跨分片截断）、音视频起点对齐。 |
| `hls/test/fixtures/generate-fixtures.mjs`、`flac-ass.mkv` | 新增 6 秒 320×180 夹具（libx265 视频 + FLAC 单声道音频 + ASS 字幕），可由脚本重新生成。 |

## 验证

- 原生测试：`npm test` → 2/2 通过（`hls_packet_timing`、`hls_media`，含新增夹具与全部新用例）。
- 发布模块：`npm run build:q` 编译并链接 `hls.node` 成功；post-build 复制 FFmpeg DLL 到 `hls/build` 因运行中的开发服务占用 DLL 失败（环境占用，非编译/链接错误）。
- 实际分片复查（目标动画《尼古喵喵》第 1 集）：
  - 修复前分片 1/2/16 首部 dts 分别为 `5.045289/5.045300`、`9.550289/9.550300`、`84.917289/84.917300`，与上一段解码时间线重叠约 0.46s。
  - 修复后为 `5.423/5.464`、`9.926/9.968`、`85.295/85.336`，与上一段末帧连续衔接；首段 `0.ts` 与修复前字节级一致（1618304 字节）。
- 浏览器复核（同一套 `hls.js` 1.7.2 + Chrome 脚本）：修复前 12s 播放丢帧累计 0→2→9→18 且 `media-internals` 出现丢帧与随机访问点告警；修复后 12s 及 86 秒附近分片播放均为 0 丢帧，`media-internals` 无丢帧/乱序/随机访问点告警。
