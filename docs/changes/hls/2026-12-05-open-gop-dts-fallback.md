# open GOP 分片起点补齐视频 dts，修复整段花屏

- 日期：2026-12-05
- 模块：hls
- 类型：修复

## 背景

某些 open GOP 片源（关键帧是 `CRA_NUT` 而不是 IDR）在播放时会出现整段花屏，持续时长正好等于一个 GOP，到下一个分片起点自动恢复。样本 `I:\番剧\薰香花朵凛然绽放\正片\12.mkv`：2:34.07–2:44.50 花屏，系统播放器正常。

排查结论（证据见“验证”）：

1. mkv 不存 DTS，libavformat 要靠前序 packet 重建。`avformat_seek_file(start_pts, AVSEEK_FLAG_BACKWARD)` 精确落在目标关键帧所在的 cluster 首包上，导致该 CRA 及其后 1 个 RASL 前导帧的 `dts = AV_NOPTS_VALUE`。
2. mpegts muxer 用 `pts - 延迟×帧时长` 反推缺失 dts；随后恢复出来的真实 dts 反而更小，触发 `prepare_input_packet()` 的“必须严格递增”检查，返回 `EINVAL` 并**拒收该 packet**。
3. `generateSegment()` 把这个写入错误连同 packet 一起 `break` 掉，分片仍然“成功”返回。丢掉的 52657 字节参考帧让整个 GOP 的 RPS 无法构造，解码器输出 10.4 秒噪点。

因果链的第 3 环尤其关键：**写失败被静默吞掉**，因此问题表现为花屏而不是报错。

## 目标与取舍

- 只修复“缺失/回退”两种异常 dts，正常递增的时间戳保持不变 → H.264 / HEVC / MPEG-2 / closed GOP 片源行为完全一致，零回归风险。
- 不做额外 I/O：不靠“多 seek 一个 GOP 让 demuxer 重建 dts”（那会给每个分片增加一个 GOP 的解复用），也不做二次重试（需要每包 clone，纯属浪费）。性能开销只有每包几次整数比较。
- 用构造阶段扫描到的真实重排量（`video_reorder_span`）给首帧定位，而不是写死 `has_b_frames`；样本里两条流的重排量分别是 2 帧和 4 帧，写死会在其中一个上翻车。
- 写失败不再静默：视频包写入失败直接让分片失败并带上 FFmpeg 错误，避免把坏分片缓存后发给播放器。
- 引入 GoogleTest 覆盖规则本身和小样本集成验证，不再依赖完整视频手测。

## 涉及文件

| 文件                                     | 改动                                                                                          | 原因                                                                |
| ---------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `hls/src/hls_packet_timing.h` / `.cpp`   | 新增                                                                                          | 分片归属判定 + 视频 dts 兜底状态机，纯逻辑、不依赖 FFmpeg，便于单测 |
| `hls/src/Hls.h`                          | 新增 `video_reorder_span` 成员                                                                | 构造扫描时统计该片源最大 pts-dts 差                                 |
| `hls/src/Hls.cpp`                        | 统计重排量；改用 `hlsClassifyVideoFrame()`；写 muxer 前 `resolve()` dts；BSF/写入失败改为上报 | 修复根因并让失败可见                                                |
| `hls/src/FFmpegLog.cpp`                  | 未改                                                                                          | 日志回调已能把 muxer 的 `EINVAL` 转发出来                           |
| `hls/CMakeLists.txt`                     | 新增 `hls_packet_timing.cpp`、`HLS_BUILD_TESTS` 选项                                          | 发布构建默认不含测试                                                |
| `hls/test/**`                            | 新增                                                                                          | 单测 + 集成测试 + 样本生成脚本                                      |
| `hls/cmake-test.mjs`、`hls/package.json` | 新增 `npm test` / `npm run test:fixtures`                                                     | 测试入口，独立 `build-test/` 目录                                   |

## 实现要点

- `hlsClassifyVideoFrame()` 把原来内联在 `generateSegment()` 里的判定抽成纯函数，语义完全保持：缺失 PTS 丢弃 → 到达 `end_pts` 结束 → 未确认起点时丢弃 `pts < start_pts` 与非关键帧 → 关键帧开段 → 其余写入。open GOP 的 RASL 前导帧（`pts < start_pts` 但解码顺序在 CRA 之后）仍然写入当前分片，正好补上上一分片结尾的显示空缺。
- `HlsDtsTracker::resolve()` 在写 muxer 前运行，只处理三种情况：
    - 分片首帧缺失 dts：`pts - max(video_reorder_span + 一帧, 一帧×(video_delay+1))`，负数钳到 0。
    - 后续缺失 dts：`last_dts + 1`，尽量给真实 dts 留空档，避免自己抬高 dts 把后面的包判成回退。
    - 真实 dts 回退：`last_dts + 1`，绝不丢帧。
    - 兜底：`dts > pts` 时若能保持单调就压回 `pts`；否则跳过该包并计入 `skipped`（PTS 已落在已写时间轴之内，这一帧本来也无法正确解码）。
- 正常时间戳完全不进 `repaired` 分支，`last_dts` 只是被读取；日志里 `repaired` / `skipped` 恒为 0 即代表该片源没触发兜底。
- `drainBitstreamFilter()` 统一 BSF 的 send/receive/write，`EAGAIN` 先排空再重试一次；`send` 的其它负值和 `write` 失败都会带上 `err_msg` 走 `cleanup`，不再 `break` 后继续当成功。
- `drainBitstreamFilter` 负责 `pkt.pos = -1` 与 `stream_index`，原循环里的重复代码一并收敛。

## 行为变化与兼容性

- 正常片源（closed GOP、dts 齐全）：输出与修复前逐字节一致（集成测试用 `closed-gop.mkv` 覆盖这条路径）。
- open GOP 片源：分片起点不再丢包，TS 体积增加被补回帧的大小（样本分片 16 从 4,263,840 增至 4,320,428 字节）。
- 单个分片生成耗时无变化（样本实测 8ms → 8~10ms，属噪声）。
- 写入失败语义从“静默返回坏分片”变为“分片失败”，Node 层会收到 reject 而不是拿到花屏数据。
- 新增公开脚本：`npm test`、`npm run test:fixtures`；`npm test` 首次运行需要网络拉取 GoogleTest。

## 验证

- `npm test`（`cmake-test.mjs` → GoogleTest + ctest）：`hls_packet_timing` 16 个用例、`hls_media` 集成用例，全部通过。
- 集成测试的回归价值：用旧版 `hls.node` 跑 `open-gop.mkv` 会在第 1、2 段各出现 2 条 `non monotonically increasing dts`；新版为 0 条。
- 真实片源（`build-test/hls.node`，Release）：抽测分片 0/1/5/15/16/17/30/50/90/130/150/179，**全部 0 条拒包日志**，每段 `repaired video dts packets=2, skipped=0`。
- 解码检查：`ffmpeg -v warning -i check_16.ts -f null -` 无任何告警（修复前 248/250 帧报 `Could not find ref` / `Error constructing the frame RPS`）；分片 15 同样 0 告警。
- 未验证项：`build/hls.node` 未能重建——正在运行的 `pnpm server dev` 持有该文件，`npm run build:q` 链接阶段失败（根 `AGENTS.md` 与 `hls/AGENTS.md` 记录的既有环境占用问题）。验证使用的是同源码、同编译器、同 Release 配置的 `build-test/hls.node`。
- 前端播放回归（Edge + playwright-core）未执行：需要先停掉 dev server 重建 `hls.node`，并清掉 `HlsManage` 内存里已缓存的花屏分片。

## 关联文档

- `hls/AGENTS.md`：项目实现原理、TS 时间戳约束、原生测试、验证要求、不要扩大修改范围、关键节点注释要求
- `docs/changes/hls/2026-12-05-open-gop-dts-fallback.md`（本文）
