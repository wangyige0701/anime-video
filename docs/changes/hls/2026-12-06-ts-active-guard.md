# ts() 改用 RAII 守卫管理活跃分片计数

- 日期：2026-12-06
- 模块：hls
- 类型：重构

## 背景

`Hls::ts()` 原来用「进入时 `active_ts_count++`，退出时手写 `complete()`」的方式与析构配对：

```cpp
{ lock; if (shutting_down) return {}; active_ts_count++; }
auto complete = [this] { lock; active_ts_count--; notify_all(); };
try { auto r = generateSegment(index); complete(); return r; }
catch (...) { complete(); throw; }
```

当前只有一个出口，行为是正确的。风险在于它是**静默失败**：以后若在 `generateSegment()` 之前增加任何 `return`，计数会永久多 1，而 `~Hls()` 会阻塞在 `active_ts_cv.wait(active_ts_count == 0)` 上，表现为进程退不出去，排查成本很高。

## 改动

| 文件                                  | 改动                                                                                         |
| ------------------------------------- | -------------------------------------------------------------------------------------------- |
| `src/Hls.h`                           | 新增私有嵌套类 `ActiveTsGuard`：构造即判定关停并登记，析构即归还并唤醒                       |
| `src/Hls.cpp`                         | `ts()` 改为一行构造守卫 + 直接 `return generateSegment(index)`，删除手写 lambda 与 try/catch |
| `test/integration/hls_media_test.cpp` | 新增 `ConcurrentTsKeepsActiveCountBalanced`                                                  |
| `test/CMakeLists.txt`                 | `hls_media` 设置 `TIMEOUT 120`，把「计数漏减导致的析构挂起」变成明确失败                     |

设计要点：

- 守卫必须是 `Hls` 的嵌套类，才能访问 `ctx_pool_mutex`、`active_ts_count` 和 `shutting_down`；写成外部工具类会迫使公开私有状态。
- 关停判定与计数递增放在同一临界区，与原实现一致——否则判定通过后可能被 `~Hls()` 抢先开始等待。
- 归还时先释放锁再 `notify_all()`（原实现是在锁内 notify）。语义等价，且避免等待方被唤醒后立刻又阻塞在互斥量上。
- 正常返回、提前返回、异常展开三条路径都由析构统一收尾，`generateSegment()` 一行未改。

## 验证

改动前后用**同一套测试**各跑一次，确认用例不依赖新实现、行为也无差异：

| 代码版本                         | 命令              | 结果                        |
| -------------------------------- | ----------------- | --------------------------- |
| 改动前（`git stash` 暂存新实现） | `npm test`        | 2/2 通过，`hls_media` 2.67s |
| 改动后                           | `npm test`        | 2/2 通过，`hls_media` 2.23s |
| 改动后                           | `npm run build:q` | 发布目标编译通过            |

新增用例让 4 个线程在 `contextPoolSize=2` 的池上并发请求全部分片，结束后再取一次并析构。旧实现跑同样用例也能通过，说明它验证的是「计数配对」这一不变量，而不是新类的实现细节；一旦将来漏减，析构会挂起并由 `TIMEOUT` 判为失败。

## TsTaskScheduler 调用源结论（本轮未改代码）

全项目 `configure()` 只有一个调用点：`server/src/hls.ts:12`，位于模块顶层，取 `__APP_CONFIG__.hls.globalSegmentConcurrency`（当前 `config.yaml` 为 2）。`contextPoolSize` 当前为 4，即每实例池上限高于全局并发，池不会成为瓶颈；Node 层 `HlsManage` 的 `ParallelTask(5)` 同样不是瓶颈。

因此：

- 进程级单例是正确设计——需要的是全局上限，避免「视频数 × 每实例并发」把线程数放大。
- 不存在「多实例各自配置」的需求，改成注册制属于过度设计。
- 唯一值得补的是注释：`configure()` 是进程级、仅 JS 线程调用、重复调用以后者为准。本轮只记录结论，不动代码。
