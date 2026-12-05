# hls 注释清理：去掉具体案例指认，补明 NewOrCopy 的缓冲区语义

- 日期：2026-12-05
- 模块：hls
- 类型：重构

## 背景

代码评审指出两类注释问题：

1. **把某次故障的具体现场写进了通用函数注释。** `hls_packet_timing.h` 的 `HlsDtsTracker` 说明里写着“2 分 33 秒起整段花屏就是这么来的”。该文件是纯逻辑模块，刻意不依赖 FFmpeg、也不绑定任何媒体文件；读者拿到这句话既不知道是哪个视频，也无法把它和函数行为对应起来。同类问题还有“以前写失败只 break”“曾被 muxer 拒收”“修复后的行为”等叙述——它们记录的是修改过程，而注释应当描述当前有效的设计。
2. **`hls_ts_worker.h` 的 `NewOrCopy` 注释语义不清。** 原文是“NewOrCopy 在运行时禁止外部 Buffer 的环境会自动复制，并立即调用相同的 finalizer 释放 data_owner”，没有说清“什么环境、为什么退化成复制、两条路径下 finalizer 各在什么时候调用”，读者无法判断所有权转移是否始终成立。

## 清理原则

- 注释只描述**当前实现**与**通用机制**，不出现具体文件名、具体时间点、具体事故现场。
- 不跨层指认：原生模块的注释不描述“前端看到什么”，只说输出数据的性质。
- 不写修改史：删除“以前 / 曾被 / 修复后 / 不再”这类只有对比上一版才有意义的措辞。
- 保留必要的格式特征（例如“mkv 不存 DTS”“open GOP 的 CRA + RASL”）——它们解释的是**为什么这样处理**，与具体案例无关。

## 逐条改动

| 文件                                 | 原表述                                                       | 现表述                                                                 |
| ------------------------------------ | ------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `src/hls_packet_timing.h`            | 2 分 33 秒起整段花屏就是这么来的                             | 描述拒包 → 参考帧缺失 → 整段 GOP 无法解码的通用因果，止于随机访问点    |
| `src/hls_packet_timing.h`            | 判定顺序与既有实现严格保持一致，唯一新增的是……               | 直接列出判定顺序与“起点确认后不检查 PTS 下界”的规则本身                |
| `src/hls_packet_timing.cpp`          | mkv 在 seek 之后没有历史可重建                               | mkv 不存 DTS，seek 之后没有前序 packet 可供重建                        |
| `src/Hls.cpp` `drainBitstreamFilter` | 以前写失败只 break……前端看到的就是整段花屏                   | 写失败的 packet 从输出消失；若为参考帧则分片仍“成功”返回，直到播放暴露 |
| `src/Hls.cpp` 重排跨度统计           | 重排量（B 帧深度）                                           | 最大解码重排跨度，单位是 time_base 的 tick，不是 B 帧个数、不能当秒用  |
| `src/Hls.cpp` BSF `EAGAIN` 分支      | 绝不沿用以前“直接丢包”的处理                                 | 说明此时为什么不能丢包，以及必须先 drain 再重试                        |
| `src/Hls.cpp` 跳过计数               | 便于发现同类片源；正常片源恒为 0                             | 反映该分片时间戳异常程度；正常输入恒为 0                               |
| `src/Hls.cpp` muxdelay 说明          | 前端按需请求                                                 | 每个分片由播放器按需单独请求                                           |
| `src/Hls.h` `video_reorder_span`     | 该片源实际的 B 帧重排量                                      | 该媒体实际出现的最大解码重排跨度，单位与用途分别说明                   |
| `src/hls_ts_worker.h`                | 运行时禁止外部 Buffer 的环境会自动复制，并立即调用 finalizer | 见下方“NewOrCopy 注释”                                                 |
| `test/unit/*_test.cpp`               | 取自真实故障片源 / 真实故障分片（154.071s 起）/ 曾被拒收     | 取自一次实际故障的包序列 / 故障分片起点 / 回退 dts                     |
| `test/integration/*_test.cpp`        | 校验修复后的行为 / 不再拒包                                  | 校验分片输出：dts 严格递增、不拒包、可解码                             |

### NewOrCopy 注释

`Napi::Buffer::NewOrCopy`（`node-addon-api/napi-inl.h`）的实际行为是：先调 `napi_create_external_buffer` 让 Buffer 直接引用原生内存；若返回 `napi_no_external_buffers_allowed`（受限或嵌入式运行时），退化为 `Buffer::Copy` 复制一份，并在复制后**立即**调用 `FinalizeData::WrapperGC`。因此注释现在明确写出两条路径各自何时调用 finalizer，从而说明 `data_owner` 的所有权转移与路径无关、不会泄漏。同时补上 `data.empty()` 分支的语义：返回 0 长度 Buffer 并正常 resolve，由 Node 层按长度判断。

## 验证

- `npm run build:q`：编译通过。
- `npm test`：`hls_packet_timing` 与 `hls_media` 两个目标全部通过（0.68s）。
- 本次只改注释文本，未触碰任何表达式、类型或构建配置，运行时行为不变。
