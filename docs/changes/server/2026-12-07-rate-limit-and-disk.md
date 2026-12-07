# P6 收尾：写操作的限流与磁盘阈值

## 背景

路线图 P6「库管理底座」里，名称策略（`src/library/names.ts`）、`resolveCreateTarget()`（`src/library/paths.ts`）、`.data` 读写拒绝、反向代理语义（`trustProxy` / `allowedProxyHosts` + 行为矩阵用例）此前已落地。缺的是设计 `04` 第八节要求的**限流**与**磁盘空间下限**，以及它们依赖的两个状态码。

## 改动

### 1. 状态码

`shared/http-status.ts` 增加 `TooManyRequests = 429` 与 `InsufficientStorage = 507`。前端统一错误提示已经直接展示 `message`，不需要为这两个码加分支。

### 2. 限流

- `shared/security-limits.ts`：10 分钟窗口 + 按动作登记的上限表（新建系列/季 10、上传会话 20、图片下载 30、下载任务 20、清理 1），以及每个动作的中文名（用于 429 文案）。
- `server/src/security/rate-limit.ts`：`createRateLimiter()` 生成进程内滑动窗口，按「动作 + 可选 key」分桶，超限抛 429 并给出剩余秒数；桶数超过 500 时清理过期桶，避免长跑无界增长。`rateLimiter` 是进程级单例。
- 与 `bangumi/hint-limit.ts` 同一套实现思路，但没有合并：那个限的是「补充说明」这一个动作、且带模型 token 语义，合并会让两边的窗口参数互相绑死。

### 3. 磁盘阈值

- `server/src/utils/disk.ts`：`readFreeBytes()` 用 `fs.statfs` 的 `bavail × bsize`（不含 root 保留块，Linux 上比 `bfree` 更保守），`assertDiskSpace()` 比对 `server.diskFreeMinBytes`，不足抛 507 并给出「可用 / 需要」两个数值；`formatBytes()` 供文案使用。`ENOENT` 不吞：路径错了和空间不足是两回事。
- 配置三处同步：`config.yaml`、`shared/config.d.ts`、`docs/configuration.md`（`server.diskFreeMinBytes`，默认 2GiB）。

### 4. 接线（第一个消费者）

`POST /data/series/:seriesId/images/download` 在**发请求之前**依次执行 `rateLimiter.consume('imageDownload', seriesId)` 与 `assertDiskSpace(series.getDirectory())`：一次能拉十几张海外图，超频与空间不足都要在产生副作用前拒绝。

## 未包含（有意）

**一次性确认令牌**（`POST /data/security/confirm`）本批不做：设计 `04` 第九节点名它的首批消费者是「换源覆盖」与「清理脚本」，两者都还没落地；现在实现只会得到一个没人调用的端点。等 P7 之后有危险操作时再连同它的中间件一起加。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- 新增 `test/server/rate-limit.test.ts`（6 例）：窗口内计数、超限 429 文案含剩余秒数、窗口过期、动作与分桶互不影响、桶数上限清理。
- 新增 `test/server/disk-space.test.ts`（6 例）：`bavail` 取值、`ENOENT` 透传、充足放行、不足 507、边界相等放行、字节格式化。
- 服务端全量 **47 文件 429 例**通过。
