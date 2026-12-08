# 上传会话与分片

分片上传的第一段：**把字节安全写进 `.part`**。落位（`complete`）与图片入库是后续批次，本页只描述已实现的部分——现在没有任何 `rename`、没有任何库写入，所以「传到一半」永远不会影响已有数据。

设计来源：`.workbuddy/design/05-download-upload.md` 5.1 / 5.3。

## 端点

| 方法 | 路径 | 入参 | 返回 |
| --- | --- | --- | --- |
| POST | `/data/upload/sessions` | `{ kind: 'video', seasonId, fileName, size }` 或 `{ kind: 'image', seriesId, fileName, size }` | `{ uploadId, chunkSize, expiresAt, uploadedBytes }` |
| GET | `/data/upload/sessions/:uploadId` | — | `{ uploadId, kind, fileName, size, chunkSize, uploadedBytes, expiresAt }` |
| PUT | `/data/upload/sessions/:uploadId/chunks/:index` | `application/octet-stream` 裸字节流 | `{ received }` |
| DELETE | `/data/upload/sessions/:uploadId` | — | `{ deleted: true }` |

`chunkSize` 由服务端下发（video 8MiB、image 1MiB），前端**必须**按它切：偏移是按 `index × chunkSize` 算的，前端自己换一个尺寸会让整条链路错位。

## 会话

- **只在进程内存**（`server/src/upload/session.ts`），磁盘上只有 `<目标>/.upload-<uploadId>.part`。服务重启后旧 `uploadId` 一律 **410**，前端提示重新上传——设计里明确不做跨重启续传。
- TTL 30 分钟，**从最后一次活动算**：每写成功一片就续期，一小时的大文件不会在中途失效。
- 会话数上限 32，满了先清过期，仍满返回 **429**。没有这个上限等于允许脚本无限建会话把内存刷满。
- 过期 → **410**，从未存在 → **404**。两者必须分开：前者前端该提示「重传」，后者说明客户端传错了 id。
- `DELETE` 对过期会话按成功处理：用户点「取消」的意图是「别留着」，不是查询状态。

## 分片

三条硬规则（`server/src/upload/chunks.ts`）：

1. **按偏移对位**：`index × chunkSize` 必须等于 `.part` 当前大小，否则 **409** 并带上期望与实际偏移。跳片会留下空洞，而空洞在视频里表现为「能播、放到中间卡死」，比直接失败更难查。
2. **流式追加**：`fs.open(partPath, 'a')` + 逐块 `handle.write`，不在内存聚合；1GB 文件也不占 1GB 内存。
3. **超量回滚**：本片最多写 `min(chunkSize, size - received)`；超了返回 **400** 并把文件 `truncate` 回写前长度——否则半片数据留在文件里，后续所有分片偏移全错。

另外：

- **先探测再 open**：偏移不对时不会顺手创建一个空 `.part`（否则「还没开始传」和「传错位置」留下同一个空文件）。首片之前文件不存在按 0 算。
- **磁盘是唯一事实**：进入临界区先 `stat`，以文件实际大小校验偏移并回写内存值。内存与磁盘不一致（进程重启、用户手工删文件）时以文件为准。
- **空片拒绝**（400）：空片不推进偏移，允许它只会让前端重试逻辑打转。
- **同会话串行**：每个 `uploadId` 一把 Promise 链锁。并发 PUT 会读到同一个 `received`，两片都通过校验却按到达顺序拼接——前端顺序传也挡不住网络重试与多标签页。

## 目标解析与安全

目标**不接受客户端给路径**：

- `kind=video`：`seasonId` → `Series.getSeasonById()` → `season.getDirectory()`
- `kind=image`：`seriesId` → `series.getDirectory()/.img`（不存在时建出来）

两者解析后立刻 `assertUserWritablePath()`，`.data` 永远不是合法落位。`.img` 本身是点目录但它是合法的图片容器，只拒 `.data` 不会误伤。

创建会话前先 `assertDiskSpace()`（阈值 `server.diskFreeMinBytes`）：空间不够当场拒绝，不该让用户传完 1GB 才发现。

文件名走 `normalizeEntryName()`（与新建目录同一入口）：非法字符、Windows 保留名、结尾点空格、80 字符上限。

## 中间件实测结论

`koa-body` 的 `body()` 不解析 `application/octet-stream`，`ctx.req` 是完整的可读流。已用最小复现验证：1MiB 裸流经 `body()` 后仍能读出 `bytes: 1048576`，`ctx.request.body` 为 `undefined`。不要为了分片去关掉全局 `body()`，那会顺带弄丢 JSON 解析。

## 日志

创建与放弃各记一条：`upload.session.created`（含 `kind` / `size` / `chunkSize`）与 `upload.session.dropped`。分片不逐片记日志——一次上传几十条日志没有价值，失败原因在响应体里。

## 未实现（后续批次）

- `POST /upload/sessions/:uploadId/complete`：体积与容器签名校验、同名 409、`rename` 落位、登记集。
- `POST /series/:seriesId/images/upload`：图片入库与引用写入。
- 前端上传对话框（`UploadVideoDialog.vue`）。
