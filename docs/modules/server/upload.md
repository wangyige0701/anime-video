# 上传会话与分片

分片上传：**把字节写进 `.part`，校验通过后落位**——视频变成季里的一集，图片变成系列图集里的一条引用。「传到一半」永远不会影响已有数据：落位之前的任何失败都只留下一个点开头的临时文件。

设计来源：`.workbuddy/design/05-download-upload.md` 5.1 / 5.3。

## 端点

| 方法   | 路径                                            | 入参                                                                                                                                  | 返回                                                                                        |
| ------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| POST   | `/data/upload/sessions`                         | `{ kind: 'video', seasonId, fileName, size, replaceEpisodeId?, slotId?, sourceId? }` 或 `{ kind: 'image', seriesId, fileName, size }` | `{ uploadId, chunkSize, expiresAt, uploadedBytes }`                                         |
| GET    | `/data/upload/sessions/:uploadId`               | —                                                                                                                                     | `{ uploadId, kind, fileName, size, chunkSize, uploadedBytes, expiresAt, replaceEpisodeId }` |
| PUT    | `/data/upload/sessions/:uploadId/chunks/:index` | `application/octet-stream` 裸字节流                                                                                                   | `{ received }`                                                                              |
| POST   | `/data/upload/sessions/:uploadId/complete`      | —（仅 `kind=video`）                                                                                                                  | `{ episodeId, path, fileName, container, replace? }`                                        |
| POST   | `/data/series/:seriesId/images/upload`          | `{ uploadIds: [] }`（≤20）                                                                                                            | `{ created: ['.img/...'], failed: [{ uploadId, fileName, message }] }`                      |
| DELETE | `/data/upload/sessions/:uploadId`               | —                                                                                                                                     | `{ deleted: true }`                                                                         |

`chunkSize` 由服务端下发（video 8MiB、image 1MiB），前端**必须**按它切：偏移是按 `index × chunkSize` 算的，前端自己换一个尺寸会让整条链路错位。

`slotId` 是「给空集占位补文件」：会话创建时校验占位存在，落位时文件名由占位生成
（`第 05 集 <官方标题>.<ext>`，只沿用所选文件的扩展名），落位成功后把官方标题/类型写进集并消费占位。
与 `replaceEpisodeId` 互斥。细节见 [episode-slots.md](./episode-slots.md)。

## 访问控制

上传是「往片库里写文件」，因此在两层上都只对电脑端开放：

| 层     | 规则                                                                                                                                            | 位置                               |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| 前端   | 入口用 `useEditable()`（电脑形态 **且** 管理权限）；手机与只读设备上连按钮都不渲染                                                              | `web/src/utils/permission.ts`      |
| 服务端 | 全部端点都在 `/data` 下的写操作里，命中 `localOnly()`：只放行**本机来源**（回环或本机网卡 IP）与**管理码配对**的设备，局域网只读 token 一律 403 | `server/middlewares/local-only.ts` |

前端只是「看不见」，真正的门在服务端：手机读屏拿到 token 后直连接口照样被拒（`test/server/local-only.test.ts` 有用例守着会话、分片、完成、图片入库四个写入口）。唯一放行的读入口是 `GET /data/upload/sessions/:uploadId`（续传进度查询，无副作用）。

## 会话

- **只在进程内存**（`server/src/upload/session.ts`），磁盘上只有 `<目标>/.upload-<uploadId>.part`（换源是 `.replace-<集 id>.part`）。服务重启后旧 `uploadId` 一律 **410**，前端提示重新上传——设计里明确不做跨重启续传。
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
- **磁盘是唯一事实**：进入临界区先 `lstat`，要求 `.part` 是普通文件（不存在按 0 算），以文件实际大小校验偏移并回写内存值。内存与磁盘不一致（进程重启、用户手工删文件）时以文件为准；`.part` 被换成符号链接时直接 400——`open('a')` 会顺着链接把分片写进别人的文件。
- **空片拒绝**（400）：空片不推进偏移，允许它只会让前端重试逻辑打转。
- **同会话串行**：每个 `uploadId` 一把 Promise 链锁。并发 PUT 会读到同一个 `received`，两片都通过校验却按到达顺序拼接——前端顺序传也挡不住网络重试与多标签页。

## 目标解析与安全

目标**不接受客户端给路径**：

- `kind=video`：`seasonId` / `replaceEpisodeId` → `Series.getSeasonById()` / `Series.getEpisodeById()` → 季目录
- `kind=image`：`seriesId` → `series.getDirectory()/.img`（不存在时建出来）

两者解析后立刻 `assertWritableDirectory()`：先拒内部目录（`.data`、`.trash`），再按 **realpath** 判白名单。`resolveRealPath()` 会把目录链接解析到真实位置，所以「看起来在库内、实际指向库外」的 Junction 也会被拒；`.img` 是合法图片容器，不在内部目录集合里，不会误伤。

只判 `.data` 是不够的（那正是这一轮修掉的缺口）：目录链接、会话存活期间目标目录被替换，都能让文件写到配置目录之外。因此**创建会话时判一次，落位前再判一次**——会话可以活 30 分钟，中间目录被换掉只能在写之前发现。

`.img`（图片上传、Bangumi 图床下载）与季目录（视频）都走同一个判定。

创建会话前先 `assertDiskSpace()`（阈值 `server.diskFreeMinBytes`）：空间不够当场拒绝，不该让用户传完 1GB 才发现。

文件名走 `normalizeEntryName()`（与新建目录同一入口）：非法字符、Windows 保留名（`CON .txt`、`CONIN$` 这类点前带空格的也算）、结尾点空格、80 字符上限。

## 落位（`complete`）

顺序是刻意的：**先验证、再改名、最后装配**。改名之前任何一步失败，磁盘上只有一个点开头的 `.part`，库与已有集完全不受影响。

1. **体积与文件类型**：`.part` 必须是**普通文件**（`lstat`，防被换成符号链接后 rename 进季目录），大小必须等于声明的 `size`，否则 400「还没传完」，**保留 `.part`**（可以续传）。
2. **扩展名**：必须命中 `config.yaml` 的 `allowedVideoExtensions`；不在白名单返回 400 并删除临时文件（同一份文件重试没有意义）。
3. **容器识别**：用 `file-type` 识别真实类型（见下），认不出返回 400 并删临时文件。
4. **同名冲突**：目标已存在返回 **409**，不自动加 `-1`（静默改名会让人找不到刚传的东西）。**保留 `.part`**，用户删掉同名文件后可原样重试。
5. **路径复核**：`path.dirname(目标)` 必须仍是目标目录，且目录再过一次 `assertWritableDirectory()`。
6. **rename**：`.part` → 季目录下的正式文件名。
7. **装配**：`Series.updateSeries(seriesId)` 只刷新这个系列；随后按绝对路径从**同一轮扫描结果**（`series.seasons` → `season.episodes`）取回该集并返回 `episodeId`，不再调用 `Season.getAllSeasons()` / `Episode.getAllEpisodes()` 重复扫描。新集的 `sourceId` 写 `upload`——本地文件也有来源可追溯，空串留给「来源未知」的历史数据。

改名之后若扫描没登记成集（理论不会发生，除非库配置被改），返回 500 并提示刷新——**不回滚删文件**：删掉一个已经完整传完的视频，比让用户点一次刷新糟得多。

### 容器识别（`file-type`）

判定交给 `file-type`，不再自己比 magic bytes：手写的版本能认出「看起来像 EBML 的四字节」，认不出「是不是真的 Matroska」。`container.ts` 用 `read-chunk` 读取文件头部 **4100 字节**（与 `file-type` 的探测上限一致，也是上游 README 对「只取文件开头一段判类型」给出的 `read-chunk` + `fileTypeFromBuffer()` 用法）再交给 `fileTypeFromBuffer()`，不会把整个视频读进内存，也不需要 ffprobe——这一步发生在请求里，跑 ffprobe 要几十秒。**不要退回手写 `fs.open()`/`read()`**：读取交给成熟依赖，项目只保留 `file-type` 的容器判定与白名单映射。

**不要改回 `fileTypeFromFile()`**：`file-type` v22 的 `fromFile` 内部通过 `importAtRuntime('strtok3')` 取 Node 文件 tokenizer，并带 `@vite-ignore` / `webpackIgnore` 专门让打包器跳过（Node 专用分支的浏览器兼容设计），所以打包产物不会内联这行动态导入；生产目录只有 bundle、没有 `node_modules` 时运行时报 `ERR_MODULE_NOT_FOUND`，异常又被 `detectVideoContainer` 的 `try/catch` 吞成 `null`，表现是**所有合法 MP4 都被判「不是可识别的视频容器」**（2026-12 真实故障）。`fileTypeFromBuffer()` 只依赖静态打包的 `strtok3/core`；`test/server/video-container.test.ts` 覆盖四种容器头部、只读头部、非视频/短文件与不存在文件，生产包也应在无 `node_modules` 的目录复核。`read-chunk` 与 `file-type` 均通过 pnpm 命令添加/维护，不手改依赖文件。

映射只收白名单内的四组，其它类型（MPEG-TS、ASF 等）即使被 `file-type` 认出也按「认不出」拒绝，因为扩展名白名单里没有它们：

| 容器       | `file-type` MIME                              | 对应扩展名           |
| ---------- | --------------------------------------------- | -------------------- |
| `mp4`      | `video/mp4`、`video/x-m4v`、`video/quicktime` | `.mp4` `.m4v` `.mov` |
| `matroska` | `video/x-matroska`、`video/webm`              | `.mkv` `.webm`       |
| `flv`      | `video/x-flv`                                 | `.flv`               |
| `avi`      | `video/vnd.avi`、`video/x-msvideo`            | `.avi`               |

代价是比手写签名严格：只有 EBML 头、没有合法 DocType 的截断文件会被拒。这类文件本来也播不了，按「可播放性优先」拒绝即可。

## 图片入库

图片走 `POST /series/:seriesId/images/upload`，不是 `complete`：视频要登记**集**（走扫描装配），图片只往图集里追加**引用**。

每张的处理顺序（`server/src/upload/images.ts`）：

1. 会话存在且 `kind=image`，且会话里记的 `seriesId` 与路径一致——**会话才是目标**，路径上的 seriesId 只用于确认；
2. `.part` 必须是普通文件（`lstat`）且大小等于声明值，否则记 `failed`「还没传完」并**保留会话**（可续传）；
3. 用 `read-chunk` 读头部（最多 256KiB）做 `inspectImage()`：`file-type` 的 `fileTypeFromBuffer()` 嗅探类型（只收 jpg/png/webp/gif，APNG 按 png 接收）+ `image-size` 读宽高 + 像素上限。不认则删临时文件、丢会话（同一份坏文件重试没有意义）；
   - 嗅探与视频容器共用 `file-type`，头部读取与容器共用 `read-chunk`，不再手写 magic bytes 或 `fs.open()`/`read()`；`file-type` 是异步 API，`sniffImageType()` / `inspectImage()` 调用时必须 `await`；
4. 按**内容 sha256 前 16 位**命名成 `.img/<hash>.<ext>`（与 Bangumi 下载图同一套命名），同内容已存在时直接复用（幂等，不是 409）；
5. 落位前复核 `.img` 与目标路径（`assertWritableDirectory` + 目录一致性），不通过就记 `failed` 并保留会话；
6. `rename` 落位，`drop` 会话，把引用塞进结果；
7. 最后 `series.addImages(created)`（本身幂等、会过滤不存在引用）+ `waitDataSave()`。

**单张失败只记 `failed`**，同批其它图片照常入库（与 Bangumi 图集下载同一套语义）：用户选了五张、其中一张是改了名的文本文件，另外四张没有理由跟着失败。

只读 256KiB 而不是整个文件：PNG 的 IHDR、GIF 的逻辑屏描述符、WebP 的 VP8 头都在几十字节内，JPEG 的 SOF 通常也在 1KB 内，256KiB 给带大 EXIF 的相机图留足余量。

## 中间件实测结论

`koa-body` 的 `body()` 不解析 `application/octet-stream`，`ctx.req` 是完整的可读流。已用最小复现验证：1MiB 裸流经 `body()` 后仍能读出 `bytes: 1048576`，`ctx.request.body` 为 `undefined`。不要为了分片去关掉全局 `body()`，那会顺带弄丢 JSON 解析。

## 换源（`replaceEpisodeId`）

同一个上传链路，落位方式不同（`server/src/upload/replace.ts`）。触发方式是在创建会话时带上 `replaceEpisodeId`。

**为什么不能只靠扫描**：`episode.id = md5(库前缀 + 系列/季/文件名)`，片源换了名字就变，id 必然跟着变。扫描只会「删旧行、插新行」，而播放进度、上次观看、收藏全挂在旧 id 上。因此换源必须显式迁移。

顺序（失败语义与新增一致：改名之前任何一步失败，磁盘上只有 `.part`，库与已有集不动）：

1. **校验目标**：集 id 与 `seasonId` 必须相互印证（防伪造把某集换成另一季的文件）；网络片源与集当前 `sourceId` 相同 → **409**「已经是该片源」（本地上传的 `upload` 不参与这个判断，否则同一集永远只能换一次）。
2. **校验文件**：与新增共用 `validateVideoPart()`（体积 → 扩展名 → 容器签名）。
3. **目标名**：季内已有文件（含旧文件）重名时加 `-2`/`-3` 后缀。**绝不覆盖别的集，也绝不覆盖旧文件**。
4. **rename**：`.replace-<集 id>.part` → 新文件名。
5. **旧文件入库根 `.trash/episodes/<yyyyMMddHHmmss>-<原文件名>`**：不自动清理；移动失败**不阻断换源**，只记 `upload.replace.partial` 并让旧文件留在原位。符号链接不动：移走链接不会带走目标文件。目录与 `.data` / `.img` 一样带 Windows 隐藏属性（`ensureTrashDir()`，老库在第一次读列表时补），清理走 `GET/DELETE /data/library/trash`（见下）。
6. **扫描装配**：`Series.updateSeries()` 删掉旧行（文件已不在）、插入新行；随后 `findEpisodeByPath()` 直接读本轮 `season.episodes` 定位新集，不重复枚举季目录。
7. **搬旧行资料**：`title` / `kind` / `sourceId` 写到新行；`sort` 用 `updateEpisodeSort()` 搬回旧位置——扫描默认把新集排在末尾，不搬就成了「多了一集」。
8. **写 id 映射**：`appendIdMap()` 向 `<库根>/.data/idmap.json` 追加 `old→new` 并更新 `generatedAt`（**严格递增**，同一毫秒内连续换源也要保证前端能判定为更新）。
9. **清 HLS 实例缓存**：旧路径与新路径都 `HlsManage.drop()`，否则播放器继续放旧分片（原生模块缺失时只记日志）。

响应里的 `replace = { oldEpisodeId, episode, idMapPatch, trashed }` 三个用途：前端立刻 `applyIdMap()`（不等刷新）、详情页重取系列、提示旧文件是否进了回收目录。

**同一集同时只允许一个换源任务**：`replaceOwners`（集 id → uploadId）在内存里占位，第二个会话 **409**。没有这把锁，两个任务的 `.part` 与 rename 会互相踩。进程重启后会话表丢失，磁盘上的 `.replace-<id>.part` 就是垃圾：下次创建会话时若没有活会话占用，直接删掉——不清的话新会话第一片会因「偏移不等于文件大小」被判 409。

### 用季目录里已有的文件换源（`POST /data/season/:seasonId/episodes/:episodeId/replace-local`）

外部客户端（迅雷这类不归本服务管的下载器）下完的文件不会进任务表：用户把它放进季目录，扫描只会让详情页「多出一集」，新旧两份文件并存，没有任何手段把两者关联起来。这条入口把**已经在季目录里的文件**指定成目标集的新片源，走的是同一个 `replaceEpisodeWithFile()`（第 3–9 步完全复用），只是「新文件从哪来」不同。

- **只收文件名，不收路径**：路径由 `seasonId` 拼，且必须是季目录**第一层**的普通文件（`basename` 校验 + `lstat` 是文件）；子目录、点开头、`../` 一律拒绝——下载器给多文件种子建的子目录不能当片源。
- **文件名保持原样**，不套 `normalizeEntryName()`：真实下载名常带全角斜杠（`[简／繁]`），NFKC 后会被判非法，但这些文件已经在磁盘上、本来就合法；改名只会让用户在目录里找不到。只校验扩展名白名单与容器签名。
- **选自己换自己 → 400**：那会把这一集的片源直接搬进回收目录。
- 源即目标（文件本来就在季目录、名字不变）时**不搬也不判冲突**，`rename` 直接跳过；集 id 因此保持不变，`idMapPatch` 里 `old→new` 指向的正是这个文件。
- 幂等边界：换完再点一次，旧文件已在 `.trash/episodes/`，季里只剩新片源，候选列表里也就不再有旧文件可选。

**鉴权与上传换源同一档**：`localOnly()` 按「`POST /data/**`」整表拦截，只有本机（或管理码配对的管理权限）能调；前端入口同样挂在 `useEditable()` 的「更多」菜单里，手机与只读设备看不到。

### 回收站（`GET/DELETE /data/library/trash`）

换源进来的旧片源之前只有「写」：没有任何接口能列出或清理，用户只能去资源管理器翻隐藏目录。现在两条都补齐：

- `GET` 按库根列出 `.trash/episodes` **第一层**的文件名、大小与时间；空目录/目录不存在返回空，不是错误。只读，`@AdminOnly()`（只给本机与管理设备）。
- `DELETE` 参数走**查询串**（`?root=<库根>&names=<文件名>`，`names` 可重复）：`koa-body` 默认不解析 `DELETE` 的请求体，为一个接口把 `DELETE` 加进全局 `parsedMethods` 会连带改变所有 DELETE 的行为。`names` 缺省表示清空该根（目录本身保留，换源还能继续往里放）；批量时前端按 20 个一批发送（URL 有长度上限）。库根必须是**配置过的根**（`path.resolve` 比较），文件名必须是纯 basename（带 `/`、`\`、`.`、`..` 一律 400），且只删第一层的普通文件——子目录与链接跳过，不给路径穿越与「误删用户塞进来的东西」留口子。
- 删除是幂等的：文件已经不在了就返回 `deleted: 0`，不报错。
- 目录创建时 `ensureTrashDir()` 顺手 `attrib +h`；隐藏规则上线前建的老 `.trash` 在第一次 `GET` 列表时补属性（进程内缓存，只跑一次）。隐藏只防误触，不是安全边界——HTTP 层仍按路径段拒绝写入 `.trash`。

## 日志

创建与放弃各记一条：`upload.session.created`（含 `kind` / `size` / `chunkSize` / `replaceEpisodeId`）与 `upload.session.dropped`。落位成功后记 `upload.episode.created` 或 `upload.episode.replaced`（后者带 `oldEpisodeId` 与 `trashed`）。换源中的非致命失败记 `upload.replace.partial`。分片不逐片记日志——一次上传几十条日志没有价值，失败原因在响应体里。

## 未实现（后续批次）

- 网络片源换源（P9）：`sourceId` 已经能写 `mikan:<infohash>`，缺的是「从磁力/下载引擎拿到文件」这一段。
- 前端图片上传入口（服务端 `POST /series/:seriesId/images/upload` 已就绪，缺图集面板的挂载点）。
