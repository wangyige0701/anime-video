# P8① 上传会话与分片写入

## 背景

上传链路的四批里的第一批：**把字节安全写进 `.part`，不落位、不写库**。设计 `05` 5.1 已定流程，5.4 是施工清单；这一批只做「会话 + 分片」，`complete` 与图片入库留给后续。

## 改动

### 1. 共享边界（`shared/upload-limits.ts`）

| 常量 | 值 | 理由 |
| --- | --- | --- |
| `UPLOAD_CHUNK_SIZE_VIDEO` | 8 MiB | 本地回环一片几十毫秒，断点粒度够细 |
| `UPLOAD_CHUNK_SIZE_IMAGE` | 1 MiB | 图片本来就几 MB，8MiB 切不出第二片 |
| `UPLOAD_SESSION_TTL_MS` | 30 分钟 | 空闲超时；每次写分片续期 |
| `UPLOAD_ACTIVE_SESSION_MAX` | 32 | 会话在内存，无界就是内存泄漏 |
| `UPLOAD_VIDEO_MAX_BYTES` | 32 GiB | 够 4K 原盘一集 |
| `UPLOAD_CHUNK_MAX_BYTES` | 8 MiB + 64 KiB | 挡住「用分片接口传整个文件」 |

图片单文件上限不在这里：沿用 `server.imageMaxDownloadBytes`（同一张图，下载与上传不该有两套边界），由 schema 直接读配置。

`shared/http-status.ts` 补 **410 Gone**：会话过期与服务重启后丢失都用它，前端据此提示「重传」而不是「出错」。

### 2. 会话表（`server/src/upload/session.ts`）

- 只在内存：`Map<uploadId, { kind, targetDir, partPath, fileName, size, chunkSize, received, createdAt, lastActiveAt }>`。
- **TTL 从最后一次活动算**（不是创建时间）：一小时的大文件不会在 30 分钟处被判过期。
- 过期 **410**、不存在 **404**——两者必须分开，否则前端无法决定是「提示重传」还是「客户端传错 id」。
- 上限 32，满了先清过期、仍满 **429**。
- 每个会话一把 **Promise 链锁**：并发 PUT 会读到同一个 `received`，两片都通过校验却按到达顺序拼接。
- 不碰数据层：目标目录由 controller 解析后传入，会话表能独立测。

### 3. 分片写入（`server/src/upload/chunks.ts`）

- `index × chunkSize` 必须等于 `.part` 当前大小，否则 **409** 并给出期望/实际偏移。
- **先 `stat` 再 `fs.open('a')`**：偏移不对时不创建空文件（否则「还没开始传」和「传错位置」留下同一个空文件）。
- 流式追加，不在内存聚合；本片上限 `min(chunkSize, size - received)`，超量 **400** 并 `truncate` 回写前长度——半片数据留着会让后续所有偏移错位。
- **磁盘是唯一事实**：进临界区先 `stat`，以文件大小校验偏移并回写内存值（进程重启、用户手工删文件都以磁盘为准）。
- 空片 **400**。

### 4. 控制器（`server/controller/UploadController.ts`）

四个端点：创建 / 状态 / 写片 / 放弃。目标不允许客户端传路径：

- `kind=video` → `Series.getSeasonById(seasonId).getDirectory()`
- `kind=image` → `series.getDirectory()/.img`（缺失时建出来）
- 两者解析后立刻 `assertUserWritablePath()`，`.data` 永远不是合法落位。

创建前 `rateLimiter.consume('uploadSession')`（上限表里本来就有这个动作）+ `assertDiskSpace()`：空间不够当场拒绝，不该让人传完 1GB 才发现。

文件名走 `normalizeEntryName()`，与新建目录同一入口。`DELETE` 对过期会话按成功处理。

## 实测结论（设计 5.4 点名要验的那条）

`koa-body` 的 `body()` **不解析** `application/octet-stream`，`ctx.req` 是完整可读流。最小复现：1 MiB 裸流经 `body()` 后读出 `bytes: 1048576`、`chunks: 17`，`ctx.request.body` 为 `undefined`。所以不需要为分片关掉全局 `body()`（那会顺带弄丢 JSON 解析）。

HTTP 全链路也跑了一遍（真实库、只写 `.part`）：创建会话 → `chunkSize: 8388608` → PUT 256 KiB → `received: 262144` → GET `uploadedBytes: 262144` → DELETE → 季目录无 `.part` 残留。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- `pnpm exec vitest run server/test/upload-session.test.ts`：**15 例通过**
  - 会话：创建字段、过期 410 而非 404、过期清理、上限 429、放弃后 404
  - 分片：顺序三段累计、乱序 409 且不建文件、超量 400 且截回、空片 400、片序号越界 400、并发同片只成功一个、磁盘被外部改动以文件为准、过期写片 410
  - 与库联动：临时文件落在季目录且以点开头、放弃后季目录回到原样
- HTTP 冒烟见上；`uploadSession` 限流生效前已实测 401/403 路径由既有 CSRF 用例覆盖。

## 行为变化与已知限制

- 新增 4 个端点，都只写 `.part`；**不产生任何可见集或图片**。
- 会话只在内存，服务重启后旧 id 一律 410（设计取舍，不做跨重启续传）。
- 分片接口未校验 `Content-Type`（靠偏移与体积兜底）；前端只会发 `octet-stream`，暂不为异常客户端加分支。
