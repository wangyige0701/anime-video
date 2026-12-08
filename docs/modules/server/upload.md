# 上传会话与分片

分片上传：**把字节写进 `.part`，校验通过后落位**——视频变成季里的一集，图片变成系列图集里的一条引用。「传到一半」永远不会影响已有数据：落位之前的任何失败都只留下一个点开头的临时文件。

设计来源：`.workbuddy/design/05-download-upload.md` 5.1 / 5.3。

## 端点

| 方法 | 路径 | 入参 | 返回 |
| --- | --- | --- | --- |
| POST | `/data/upload/sessions` | `{ kind: 'video', seasonId, fileName, size }` 或 `{ kind: 'image', seriesId, fileName, size }` | `{ uploadId, chunkSize, expiresAt, uploadedBytes }` |
| GET | `/data/upload/sessions/:uploadId` | — | `{ uploadId, kind, fileName, size, chunkSize, uploadedBytes, expiresAt }` |
| PUT | `/data/upload/sessions/:uploadId/chunks/:index` | `application/octet-stream` 裸字节流 | `{ received }` |
| POST | `/data/upload/sessions/:uploadId/complete` | —（仅 `kind=video`） | `{ episodeId, path, fileName, container }` |
| POST | `/data/series/:seriesId/images/upload` | `{ uploadIds: [] }`（≤20） | `{ created: ['.img/...'], failed: [{ uploadId, fileName, message }] }` |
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

## 落位（`complete`）

顺序是刻意的：**先验证、再改名、最后装配**。改名之前任何一步失败，磁盘上只有一个点开头的 `.part`，库与已有集完全不受影响。

1. **体积**：`.part` 实际大小必须等于声明的 `size`，否则 400「还没传完」，**保留 `.part`**（可以续传）。
2. **扩展名**：必须命中 `config.yaml` 的 `allowedVideoExtensions`；不在白名单返回 400 并删除临时文件（同一份文件重试没有意义）。
3. **容器签名**：读**前 16 字节**判容器（见下），认不出返回 400 并删临时文件。
4. **同名冲突**：目标已存在返回 **409**，不自动加 `-1`（静默改名会让人找不到刚传的东西）。**保留 `.part`**，用户删掉同名文件后可原样重试。
5. **rename**：`.part` → 季目录下的正式文件名。
6. **装配**：`Series.updateSeries(seriesId)` 只刷新这个系列；随后按绝对路径从扫描结果里取回该集并返回 `episodeId`。

改名之后若扫描没登记成集（理论不会发生，除非库配置被改），返回 500 并提示刷新——**不回滚删文件**：删掉一个已经完整传完的视频，比让用户点一次刷新糟得多。

### 容器签名

对齐扩展名白名单，只认四种，读 16 字节即可判定：

| 容器 | 判据 | 对应扩展名 |
| --- | --- | --- |
| `mp4` | 偏移 4–8 是 `ftyp` | `.mp4` `.m4v` `.mov` |
| `matroska` | 开头 `1A 45 DF A3`（EBML） | `.mkv` `.webm` |
| `flv` | 开头 `FLV` | `.flv` |
| `avi` | 开头 `RIFF` 且偏移 8–12 是 `AVI ` | `.avi` |

**只读文件头，绝不 `readFile`**：那会把整个文件读进内存，4GB 视频直接撑爆堆。用 `FileHandle.read(buf, 0, 16, 0)`。

不跑 ffprobe：这一步在请求里，一个 4GB 文件跑 ffprobe 要几十秒，而这里只需要挡住「改了扩展名的 txt」。

## 图片入库

图片走 `POST /series/:seriesId/images/upload`，不是 `complete`：视频要登记**集**（走扫描装配），图片只往图集里追加**引用**。

每张的处理顺序（`server/src/upload/images.ts`）：

1. 会话存在且 `kind=image`，且会话里记的 `seriesId` 与路径一致——**会话才是目标**，路径上的 seriesId 只用于确认；
2. `.part` 大小等于声明值，否则记 `failed`「还没传完」并**保留会话**（可续传）；
3. 读头部（最多 256KiB）做 `inspectImage()`：magic bytes 认类型 + `image-size` 读宽高 + 像素上限。不认则删临时文件、丢会话（同一份坏文件重试没有意义）；
4. 按**内容 sha256 前 16 位**命名成 `.img/upload-<hash>.<ext>`，同内容已存在时直接复用（幂等，不是 409）；
5. `rename` 落位，`drop` 会话，把引用塞进结果；
6. 最后 `series.addImages(created)`（本身幂等、会过滤不存在引用）+ `waitDataSave()`。

**单张失败只记 `failed`**，同批其它图片照常入库（与 Bangumi 图集下载同一套语义）：用户选了五张、其中一张是改了名的文本文件，另外四张没有理由跟着失败。

只读 256KiB 而不是整个文件：PNG 的 IHDR、GIF 的逻辑屏描述符、WebP 的 VP8 头都在几十字节内，JPEG 的 SOF 通常也在 1KB 内，256KiB 给带大 EXIF 的相机图留足余量。

## 中间件实测结论

`koa-body` 的 `body()` 不解析 `application/octet-stream`，`ctx.req` 是完整的可读流。已用最小复现验证：1MiB 裸流经 `body()` 后仍能读出 `bytes: 1048576`，`ctx.request.body` 为 `undefined`。不要为了分片去关掉全局 `body()`，那会顺带弄丢 JSON 解析。

## 日志

创建与放弃各记一条：`upload.session.created`（含 `kind` / `size` / `chunkSize`）与 `upload.session.dropped`。分片不逐片记日志——一次上传几十条日志没有价值，失败原因在响应体里。

## 未实现（后续批次）

- 前端上传对话框（`UploadVideoDialog.vue`）。
- 换源（路线图 P8b）：复用这里的容器校验与落位，但走 `idmap` 迁移而不是新增集，不在本模块。
