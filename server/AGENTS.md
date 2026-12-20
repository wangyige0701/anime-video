# Server 服务端开发约定

## HLS 与预览图实现

服务端通过 `src/hls.ts` 的 `HlsManage` 封装 `hls/hls.node` 原生扩展，`controller/VideoController.ts` 只负责路由、参数校验、响应头和不存在资源的 HTTP 映射。C++ 图片轨道的编码、线程、GPU/CPU 传输和 fMP4 约束记录在 `hls/AGENTS.md`；服务端不得重复实现图片解码或封装。

### 配置与原生接口

`config.yaml` 是 Node 侧 HLS 配置入口：

- master、media、subtitle、image playlist 名称统一读取 `config.yaml` 的 `hls` 配置，当前图片 playlist 名称为 `image`。
- `hls.segmentMinDuration` 当前为 4 秒，`hls.contextPoolSize` 当前为 4。
- `hls.imageMaxConcurrency` 当前为 1，传给原生构造参数 `imageMaxConcurrency`，限制单个 Hls 实例的预览图工作线程数。
- `hls.imageOutputWidth`、`hls.imageOutputHeight` 当前为 320x180；`hls.imageMaxSegmentBytes`、`hls.imageMaxJpegBytes`、`hls.imageMaxCacheBytes` 当前分别为 50KiB、46KiB、8MiB，并传给同名 `image...` Node 构造配置。
- `HlsConstructor.configure({ globalSegmentConcurrency })` 使用 `hls.globalSegmentConcurrency` 限制全局 TS 分片任务并发。

`server/hls.d.ts` 声明原生扩展接口，必须和 C++ N-API 保持一致。当前图片接口包括 `image_m3u8()`、`image_init()` 和异步 `image(index)`；构造参数包括 `imageM3u8Name`、`imageMaxConcurrency`、`imageOutputWidth`、`imageOutputHeight`、`imageMaxSegmentBytes`、`imageMaxJpegBytes`、`imageMaxCacheBytes` 与 `onLog`。修改任一端接口时，必须同时检查 C++ 导出、类型声明、`HlsManage`、配置和路由调用方。

服务端依赖的原生图片契约为：复用视频 HLS 分片索引和时间范围，每段最多一张预览图；只有首次调用 `image(index)` 才懒创建独立图片线程，playlist 和 init 请求不能触发解码；默认输出为 320x180 的单 JPEG sample fMP4，完整 `.m4s` 默认不超过 50KB。原生层优先使用 GPU 解码/缩放并减少全尺寸 GPU 到 CPU 传输，硬件路径不可用时自动回退软件实现，任何图片路径都不得改变 TS 或字幕输出。

### HTTP 路由

`VideoController` 挂载在 `ServerRoot.VIDEO`，当前资源映射为：

| 路径                           | 返回内容                   | Content-Type                    | Cache-Control          |
| ------------------------------ | -------------------------- | ------------------------------- | ---------------------- |
| `/:path/master.m3u8`           | master playlist            | `application/vnd.apple.mpegurl` | `no-cache`             |
| `/:path/media.m3u8`            | 视频 playlist              | `application/vnd.apple.mpegurl` | `no-cache`             |
| `/:path/image.m3u8`            | JPEG I-frame 图片 playlist | `application/vnd.apple.mpegurl` | `no-cache`             |
| `/:path/image_init.mp4`        | 图片 fMP4 初始化段         | `video/mp4`                     | `public, max-age=3600` |
| `/:path/:id.m4s`               | 指定分片的单帧 JPEG fMP4   | `video/mp4`                     | `public, max-age=3600` |
| `/:path/:id.ts`                | 视频 TS 分片               | `video/mp2t`                    | `public, max-age=3600` |
| `/:path/:stream/subtitle.m3u8` | 字幕 playlist              | `application/vnd.apple.mpegurl` | `no-cache`             |
| `/:path/:stream/:id.vtt`       | 字幕分片                   | `text/vtt`                      | `public, max-age=3600` |

playlist 名称必须引用 `__APP_CONFIG__.hls`，不要在控制器中再写一份字符串。媒体接口直接返回原始 `Buffer`，不使用普通 JSON 接口的 `ctx.Success()` 包装，否则会破坏 hls.js 对二进制内容和 playlist 的解析。

`path` 参数先安全执行 `decodeURIComponent()` 和 `path.resolve()`，再通过 `Series.isAllowedDirectory()`、视频扩展名白名单和 `fs.stat().isFile()` 校验。分片、图片和字幕索引使用严格的非负安全整数校验，不能用宽松的 `parseInt()`。无效路径、索引或不存在的资源统一抛出 `NotFoundError`，不要把 `undefined` 作为成功响应返回。

### HlsManage 实例生命周期

`HlsManage` 按规范化输入路径的 SHA-256 建立静态 `hlsBucket`。相同文件路径复用同一个 manager，复用时会重置实例 GC；新 manager 创建原生 Hls、读取分片数量并初始化 TS 和图片缓存数组。

`resetGc()` 安排 5 分钟后的实例销毁，并在下一次调用时重新计时。复用已有 manager、media/image playlist、image init、TS 和图片请求会调用或触发该逻辑；`master()`、`subtitle_m3u8()`、`subtitle()` 当前不直接调用 `resetGc()`，首次只经过这些方法的新 manager 不应被文档误认为已经安排 GC。修改公开方法或生命周期时必须先验证这些现有调用差异。

当前没有独立的原生 `warmup()` 接口。构造 Hls 时已经同步完成媒体探测、字幕解析和视频分片边界扫描；服务端 `src/hls.ts` 只在 TS 请求后预加载后续 TS，图片轨道仍按首次 `image(index)` 请求懒创建 decoder 和线程池。

GC 会销毁原生实例、重建 TS/图片缓存、清理 timer map 并从 bucket 删除 manager；图片清理定时器会在清空 map 前逐个 `clearTimeout()`。新增定时器、后台任务或资源引用时必须增加对应释放逻辑，不能只从 bucket 删除对象。

原生 `onLog` 回调转发到绑定 `{ component: 'hls', hlsId }` 的 Pino child logger，并标记 `source: 'hls-native'`；manager 自身日志使用 `source: 'hls-manager'`。后台 HLS 任务没有请求 ctx 时继续使用该模块 logger，不要伪造 `ctx.log`。

### TS 分片缓存

TS 缓存按分片索引保存 `Promise<Buffer>`，同索引请求共享正在生成或已完成的结果。请求当前分片时会更新 `currentIndex`，并通过 `ParallelTask(5)` 向后预加载最多 5 个分片；缓存命中时还会检查后续两个索引并补充预加载。

当前索引到其后 50 个分片属于播放窗口，不设置淘汰定时器。窗口之外的旧分片使用 150 秒延迟清除。修改 TS 缓存、预加载或 GC 时必须保持现有播放窗口和并发语义，不能因图片功能改变 TS Worker、原生全局调度或主视频输出。

### 图片缓存

预览图在 `HlsManage.image(index)` 上增加独立的 Node 层缓存，不能与 TS 缓存数组或清理策略混用：

- `imageCache[index]` 保存原生 `image(index)` 返回的 `Promise<Buffer>`，以图片/分片索引为 key。
- 相同索引的并发请求直接返回同一个 Promise，避免重复占用图片线程、decoder 和 GPU。
- 每次缓存命中都会重置该索引的清理定时器，当前滑动过期时间为 30 分钟。
- Promise reject 后立即清除对应缓存和定时器，使后续请求可以重新生成；失败结果不得长期缓存。
- 索引过期时只清除该项。Hls 实例 GC 时必须清除全部 `imageWaitToClear` 定时器、清空 timer map 并重建 `imageCache`，防止 manager 销毁后仍被定时器引用。

图片缓存时间虽然长于 TS 缓存，但 Hls 实例本身仍受 5 分钟无访问 GC 控制；GC 发生时图片缓存随实例及时释放。不要为延长图片缓存而改变现有实例 GC 时间，也不要在 Node 层缓存解码帧或未经压缩的图像数据。

## 项目结构

`server/` 是基于 Koa、TypeScript、`koa-use-decorator-router`、Zod 和 Pino 的 API 服务。主要目录和文件职责如下：

- `app.ts`：开发入口，根据 `server` 或 `web` 参数在分支内动态导入并启动对应服务，不初始化无关模块。
- `cli.ts`：Commander 命令入口，无参数时向 stdout 输出帮助并正常退出；CLI 的 `start/stop/restart/status` 通过 `cli/manager` 控制跨进程服务，`config --json` 输出当前生效配置，并注册目录管理、证书管理（`cert`）与配对管理（`pair`）子命令。
- `cli-launcher.mjs`：pnpm 开发入口，还原 Windows `pnpm run` 产生的一层参数反斜杠转义，并预加载 `cli-userinfo-fallback.cjs` 处理 Windows `uv_os_get_passwd` 的 `ENOMEM` 系统故障，再通过 Node 的 `--import tsx` 在同一进程启动 `cli.ts`；manager/worker 继承加载参数，发布产物不使用该启动器。
- `cli/directories.ts`：目录管理 CLI 子命令，负责目录参数校验、真实路径规范化、索引解析和目录排序；通过 `Series` 读写目录配置并在变更后刷新系列缓存。
- `cli/cert.ts`：证书管理 CLI 子命令，签发与信任注册只由显式命令触发，不在启动或构建阶段自动执行。启动前 `ensureDesktopCertificates()` 只用 `readCertificateStatus({ skipTrustCheck: true })` 判四文件齐全可解析，省去 `certutil` 查信任；`cert status` 等命令保持完整检查。`restrictCertificateKeys()` 两个私钥的 `icacls` 并行执行。
- `cli/listen.ts`：按 `server.protocol` / `web.protocol` 创建 `http` 或 `https` 监听，并把 `EADDRINUSE` 转成带端口号的结论；不自动换端口。
- `cli/pair.ts`：配对管理命令（`pair code|status|reset`），直接读写数据目录里的配对状态，不经过 manager，服务未启动时也能用。
- `src/discovery/`：`protocol.ts` 定义探测包与应答结构，`identity.ts` 组装应答（含证书 SHA-256 指纹），`service.ts` 是 UDP socket 的生命周期与限流。发现挂在 API 进程内，不单独起进程。
- `src/pairing/`：`store.ts` 管理配对码与长期 token（只存 SHA-256、写入串行化、`pairing.json` 落在数据目录）。**配对码按权限分两个槽**（`codes.read` / `codes.admin`），两码并存、各自一次性消耗；单槽时代取另一种权限的码会把上一个顶掉，「打开设置页」就能静默作废终端里刚拿到的管理码。读取兼容旧的单槽 `{ code: {...} }` 格式。`attempts.ts` 按来源地址限流配对尝试。
    - **每条 token 同时是一条设备记录**：`id`（16 位十六进制，与凭据无关，可出现在接口与日志里）、`name` / `platform`（客户端配对时自报，只用于展示）、`createdIp` / `lastIp`（来源 socket 地址）、`createdAt` / `lastSeenAt`。这些字段**不参与鉴权**：换 IP、改设备名都不影响 token 是否有效。
    - **不要拿 `hash` 当设备 id**：那是凭据哈希，暴露给接口等于削弱凭据；`listDevices()` 只回 `id` 与展示字段，`revokeDevice(id)` 只删这一条（配对码与其它设备不动，`revokeTokens()` 才是全清）。
    - 旧文件里的 token 没有 `id`，`ensureState()` 读到会补一个并落盘一次（不补就没法按设备撤销）；`scope` 缺失按只读处理。
- `src/download/`：安装包分发的读取、页面渲染与路由（`/download/`、`/download/app.apk`、`/download/version.json`）。文件放在应用数据目录，`server/cli/web.ts` 里必须注册在 history fallback **之前**，否则会被改写成前端路由。
- `middlewares/app-token.ts`：在 CSRF 之前校验配对，回环地址与 `/pair` 路径放行。`pairing.enabled = false` 表示**不允许局域网访问**（局域网一律 403，仅回环可用），不是「免配对」，见「访问控制」；`controller/PairingController.ts` 提供 `POST /pair`、`GET /pair/code|status|devices`、`POST /pair/code`、`POST /pair/reset`、`DELETE /pair/devices/:deviceId`。`/pair/devices` 两个方法与 `/pair/code` 一样**只给本机**（`isLocalRequest()`），且 `/pair/*` 走的是「跳过 token 校验、由控制器自己判权限」那一路，新增端点别漏了本机校验。
- `cli/server.ts`：API 实现，创建 Koa 和装饰器路由扫描器，按顺序注册请求日志、错误、body、响应辅助和路由中间件。
- `cli/web.ts`：静态 Web 实现，托管构建产物并提供 history fallback；相对静态目录基于该模块所在目录解析。返回 `index.html` 时注入运行时配置与 CSRF 令牌（令牌随页面下发，不开接口）。
- `cli/shutdown.ts`：注册进程信号处理，关闭 HTTP 连接并调用服务的关闭回调；独立开发入口的关闭回调会退出进程，未来管理 worker 需复用资源关闭步骤但由 worker 入口决定是否退出。
- `cli/worker.ts`：管理器派生的服务 worker 入口，只动态导入目标服务并处理 ready、IPC shutdown 和 manager 断开。
- `cli/manager/`：CLI 管理器的本地 IPC 客户端、常驻 daemon、协议和运行端点；不参与 HTTP 请求路由。`status` 在管理器端点不存在时返回停止状态且不启动 daemon。停止 worker 先通过 IPC 优雅关闭；超时后 Windows 使用 `taskkill /T /F` 终止整个 worker 进程树，避免 tsx 子进程继续占用服务端口。
- `controller/`：装饰器控制器；按 data、video、image、system 等领域暴露 HTTP 接口。
- `decorators/`：项目自定义装饰器。`Validate` 使用 Zod 校验并替换解析后的 request body；`AdminOnly` 用 `createMiddlewareDecorator` 把「本机或管理设备」声明在方法上（见「访问控制」）。**替换意味着未在 schema 里声明的字段会被静默丢弃**（Zod 默认 strip）：新增请求字段必须同时改 `src/schema/`，否则表现是「前端传了、写入结果里没有」，而且不报错。改 schema 后至少留一条 `safeParse` 往返用例把字段钉住。校验失败的响应 `message` 由 `formatValidationMessage()` 组装成「字段路径：中文原因」一行，只取第一条问题——`ZodError.message` 是整段 issues 的 JSON，直接回传会让前端弹出一大段 JSON；因此参数模式里每个约束都要带中文提示，不要依赖 Zod 的默认英文文案。
- `middlewares/`：请求日志、统一异常映射和 JSON 响应辅助。
- `data/`：扫描允许的视频目录，构建 Series/Season/Episode 数据树，维护实例缓存、排序与库文件（`<库根>/.data/library.json`）持久化；`data/library/` 是库文件门面（前缀、id、图序编解码），`data/entity.ts` 提供字段派生、写入与失效的公共基类。
- `shared/library-dirs.ts`：库内目录名（`.data` / `.img` / `.trash`）与图片引用前缀的唯一来源，**只导出字符串、不 import 任何模块**；服务端、前端与脚本都从这里取，图片哈希 worker 仍保持零依赖（目录名由主线程拼好绝对路径后传入，worker 不导入项目模块）。
- `src/library/paths.ts`：路径段判定（`isDataDirPath` / `isInternalDirPath`）、读写拒绝、`assertWritableDirectory()`（内部目录 + realpath 白名单，写入口用它而不是只判 `.data`）与 Windows 隐藏属性；`resolveCreateTarget()` 是「父目录 + 目录名 → 新目录」的唯一实现（名称策略、父目录授权、逃逸检查、`.data` 保护、已存在检查、建后复核）。隐藏只走 `ensureHidden()`（进程内缓存，`attrib` 每目录一次）与 `ensureImageDir()`：系列的 `.img` 在创建、写入、列图片三处都会补属性，`.data` 由启动流程与 `ensureDataDir()` 补；`markHidden()` 失败只返回 false，不影响业务。
- `src/library/create.ts`：新建系列 / 新建季的编排。顺序固定为「限流 → 磁盘余量 → 建系列目录 → 建季目录 → 建 `.img` → 扫描 → 写资料/归属/图集 → 落盘」；失败按「先季、再 `.img`、后系列」`rmdir` 回滚（只删空目录）。目录名只当名字用，路径一律由 `resolveCreateTarget()` 拼，**任何创建入口都不接受绝对路径**。 目录名规则只有一份（`shared/entry-name.ts`，前端表单也用它），`resolveCreateTarget()` 的 409 由 `describeExistingTarget()` 换成「要加一季就选已有系列 / 换个季目录名」；`GET /data/library/entries` 只读地给出某个根下的目录名与系列季目录名，供抽屉判重与「选已有系列」，**不强制重扫**（创建时的 409 是最终裁判）；该接口返回的是库目录结构，标了 `@AdminOnly()`，只给本机与管理设备。
- `src/library/slots.ts` + `server/data/season.ts` 的 `slots`：**空集占位不是集**。它只是季配置里的一行（`slot-<集号>`），没有文件、进不了 `episodes`、不进播放列表；集号只来自 Bangumi 正片剧集（`numberOfficialSlots()`，split cour 递推成连续集号，特别篇不占位），**不许按 `eps` 估算**。绑定落位时文件名必须由占位生成（`slotTargetName()`），这样 `parseEpisodeNumber()` 能解回同一集号，绑定才是确定的；沿用下载文件名会把 `- 00` 解析成第 0 话。落位成功后写官方标题/类型/`sourceId` 并 `consumeSlot()`；文件出现后扫描还会兜底清掉被覆盖的占位。删掉的占位记 `dismissedSlots`，再同步不补回来。见 [docs/modules/server/episode-slots.md](../docs/modules/server/episode-slots.md)。
- `src/hls.ts`：原生 HLS 实例、分片预加载、TS/图片缓存和生命周期管理。
- `src/security/csrf.ts`：CSRF 来源规则与令牌校验中间件；令牌签发在 `shared/csrf-secret.ts`。
- `src/security/local-host.ts`：本机主机名白名单（回环、网卡地址、计算机名、模拟器别名）与 `Host` 头解析，供 `middlewares/host-guard.ts` 判断请求是否指向本机，防 DNS rebinding。
- `src/error/`：`ApiError`、`NotFoundError` 等 HTTP 错误类型。
- `src/integrations/`：外部服务整合层。`http.ts` 是共用的 HTTP 基础设施（`requestJson*` 走 JSON、`requestText*` 走 RSS/HTML），`bangumi/`、`ai/`、`mikan/` 是互不引用的独立模块，配置都从 `src/settings/store.ts` 读取。**User-Agent 只在 `http.ts` 注入**（默认值 `~shared/user-agent` 的 `APP_USER_AGENT`，覆盖走 `headers['User-Agent']`、大小写不敏感）：上游按 UA 放行与限流，各集成模块**不要**再写 `'anime-video/…'` 字面量，漏一处就会有站点开始拦请求。`mikan/` 见 [docs/modules/server/download-source.md](../docs/modules/server/download-source.md)。集号解析（`parseEpisodeNumber`）上移到 `src/utils/episode-number.ts`，Bangumi 与蜜柑共用一份，不要复制第二份正则。`mikan/` 内部：`search.ts` 会调 `resolve.ts` 补全番剧，所以基址校验 `ensureAllowedBaseUrl()` 必须留在 `config.ts`（放 `search.ts` 会成循环依赖）；RSS 用 `fast-xml-parser` + `zod`（`feedEnvelopeSchema` 校验外层，**`item` 逐条 `safeParse`**，一条坏数据只丢那一条），HTML 页面统一由 `html.ts` 用 `parse5` 建 DOM 取锚点/文本，**不要用正则扫 HTML/XML**，也不要退回 `unknown` + 鸭子类型。**字幕组归属只认站点结构化接口**：`groups.ts` 解析 `/Home/Bangumi/<id>` 左侧锚点（`subgroup-name subgroup-<id>`）取 `subgroupid + 显示名`，再按 `/RSS/Bangumi?bangumiId=<id>&subgroupid=<组id>` 逐组拉 RSS（上限 16 组、并发用设置 `concurrency`、缓存 10 分钟），返回条目直接带 `subgroupId/subgroupName`。**不要用标题前缀反推站点组**：`[组名]` 是发布者自由写的（改名 `黒ネズミたち` vs 站点 `Kirara Fantasia`、缺括号、合作组、`EP27 v2` 都没有统一规范）；`text.ts` 的 `groupPrefixOf()` 只作 `groupName` 展示兜底，状态机按**码位常量**认标题开头 `[`/`【` 与同种闭括号、组名里出现任何括号即中止、最多 40 个码位、缺左括号/未闭合不猜。文本净化/实体解码统一走 `text.ts` 的 `plainText()`：**`parse5` 已解码的 HTML 文本必须传 `decodeEntities: false`**，避免二次解码；实体解码拒绝 0、超上限与代理区码位。`resolve.ts` 的磁力只认 `a[href]` 的 `magnet:?xt=urn:btih:<40 hex>` + 可打印 ASCII 参数并校验 btih 匹配；字幕组文本只认 `p.bangumi-info` 的「字幕组：」行；`bangumiId` 优先 `p.bangumi-title` 链接。`parseEpisodeNumber()` 也不要为 `EP27 v2`/缺右括号这类文案扩规则。
- `src/downloads/`：下载任务表（`downloads.json`，应用数据目录）、手动刷新与提交编排，见 [docs/modules/server/downloads.md](../docs/modules/server/downloads.md)。**没有后台轮询**（用户明确要求）：进度只在 `POST /data/downloads/refresh` 时问一次下载器，别再加定时器、TTL 判死或启动恢复——这些正是被砍掉的那部分复杂度。`completed` 与 `placed` 必须分开：前者是下载器说下完了，后者是已经落进季目录并登记成集。落位（`downloads/place.ts`）认领文件靠「mtime 晚于任务创建」而不是「目录里最大的视频」，并且**源即目标时不搬也不判冲突**——下载器常把文件直接下在季目录里。换源复用 `upload/replace.ts` 的 `replaceEpisodeWithFile()`，别在下载侧写第二份 id 迁移。
- `src/downloader/`：可选下载器适配器（qBittorrent Web API / aria2 JSON-RPC），见 [docs/modules/server/download-engine.md](../docs/modules/server/download-engine.md)。**别和 `src/download/` 混**——后者是安装包下载页。三条硬约定：① 不实现 BT、不 `spawn` 下载器进程，只做客户端；② `savePath` 只能由服务端按季目录决定，不接受客户端传值，构造后仍要过 `assertWritableDirectory()`；③ 只支持同机下载器（`savePath` 是服务端视角的路径），跨机需要前缀映射，属于新功能。qB 加种必须 `autoTMM=false`，且登录失败是 **HTTP 200 + `Fails.`** 而不是 401。
- `src/utils/`：文件系统和通用判断工具；`user-data-dir.ts` 是应用数据目录（`settings.json` 与目录白名单）的唯一解析入口；`private-file.ts` 把凭据文件权限收紧到当前用户（Windows `icacls /inheritance:r`、POSIX `chmod 0600`，失败返回 `false` 不抛错）。
- `test/`：Vitest 测试和媒体目录 fixture。
- `*.d.ts`：Koa context 扩展和原生 HLS 类型声明。

`cli/manager/paths.ts` 以自身模块位置解析 server 根目录、运行目录及子进程入口，不依赖调用终端的工作目录或 `NODE_ENV`。manager 与 worker 入口沿用当前模块扩展名：通过 tsx 运行源码时为 `.ts`，经 tsc 编译后为 `.js`；派生进程继续继承 `process.execArgv`。构建必须保留 `cli/manager/paths`、`cli/manager/daemon-entry` 和 `cli/worker` 的相对目录结构及一致扩展名。若改用合并模块、扁平输出或带 hash 的打包方案，必须显式输出两个子进程入口，并同步调整入口映射与 server 根目录定位，不能只替换扩展名。该路径适配不处理 tsc 产物中的路径别名、无扩展名 ESM 导入或其他发布资源。

共享配置、路由和类型位于仓库根目录的 `shared/`、`types/`，通过 `~shared`、`~types` 使用。系列状态和类型枚举分别位于 `shared/series-status.ts`、`shared/series-types.ts`，路由配置位于 `shared/server-route-config.ts` 与 `shared/web-route-config.ts`，由控制器与前端共用。HTTP 请求响应状态码统一从 `~shared/http-status` 导入 `Status`，供响应中间件、参数校验、控制器和异常类型复用。新增共享契约应放回对应共享目录，不要在 controller 内复制常量或响应类型。只描述服务端实现的结构类型（如 `ServerToPromise`）跟随服务端代码放在 `server/data/entity.ts`，不要放进跨端 `types/`。系列状态枚举里的「全部」只是筛选哨兵，控制器写状态时用 `writableSeriesStatus` / `isWritableSeriesStatus()` 校验，不接受该值落库；`0` 是「未设置」，系列侧用 `DELETE /series/:id/status` 清除，季资料补丁则接受 `status: 0` 表达同一语义。

## 系列、季、集数据层

`server/data/` 以文件系统为媒体资源事实来源，以库文件 JSON（`<库根>/.data/library.json`）保存可编辑元数据和排序。`Series -> Season -> Episode` 对应“系列目录 -> 季目录 -> 视频文件”，控制器只通过这些领域对象读取或修改数据，不能自行扫描并维护另一套缓存。

### 磁盘布局与配置归属

同名 `.video.json` 有两份用途不同、位置不同的数据，不能混：

- **目录白名单**：应用数据目录下的 `DATA_FILE`（`server.videoConfigPrefix + server.dataFile`，默认 `.video.json`），保存允许的根目录列表。桌面 EXE（`ANIME_VIDEO_DESKTOP=1`）写系统用户目录 `%LOCALAPPDATA%\Anime Video`，直接运行 server 项目时写 `getServerRoot()`；两条分支与 `settings.json` 共用 `src/utils/user-data-dir.ts` 的 `getDataDirectory()`，`ANIME_VIDEO_DATA_DIR` 两种模式都优先。
- **库文件**：每个允许根目录下的 `.data/library.json`，形状固定为 `{ version: 2, idPrefix, series }`，series 内继续嵌套 seasons/episodes。库级内部数据（备份、id 映射、迁移报告、锁）都在同一个 `.data` 目录里。
- 根目录下的 `.video.json` 是**历史库格式（v1，顶层数组）**，运行时不再读取，只由一次性迁移脚本转换。

目录结构约定如下：

```text
允许根目录/
├── .data/                 # 库级内部数据（隐藏）
│   ├── library.json       # 唯一运行时库文件
│   └── .initialized       # 初始化标记
├── .video.json            # 仅 v1 旧库；迁移后不再存在
└── 系列目录/
    ├── 封面图片.jpg
    └── 季目录/
        └── 剧集文件.mkv
```

Series 只扫描允许根目录的直接子目录；Season 只扫描 series 的直接子目录；Episode 只登记 season 下扩展名属于 `allowedVideoExtensions` 的普通文件。**扫描一律跳过点开头的目录与文件**（`.data`、`.img`、`.upload-*.part` 等），否则 `.data` 会变成系列、`.img` 会变成季。series 根目录的直接图片按 `allowedImageExtensions` 登记，目录和指向目录的链接不作为图片。修改目录层级约定会同时影响扫描、ID、配置和客户端数据结构，不能只改某一级。

目录配置由 `DirectoryController` 接收：Zod 先校验非空字符串，`normalizeDirectories()` 再执行 `path.resolve()`、目录存在检查、`fs.realpath()` 和真实路径去重。`Common.setDirectories()` 只写入根目录列表，本身不会刷新实体；现有接口随后调用 `Series.updateSeries()` 完成扫描和缓存对账。

`Common.ensureDataDirectory()` 按解析后的数据目录在进程内缓存首次 `mkdir` Promise（失败不缓存，后续可重试），`getDirectories()` 仍被权限检查与 `Data.read()` 频繁调用时不会重复创建目录。

### 库文件、前缀与 ID

- `data/library/` 是唯一门面：`index.ts`（`LibraryRoot`：缓存、`loadAll`、前缀唯一性、`makeId`、图序编解码）、`file.ts`（v2 编解码与写前规范化）、`ids.ts`（md5 与相对路径归一化）。业务层只调用门面，不出现格式判断；旧格式知识只允许存在于一次性迁移脚本。
- 运行时**只有 v2**。根目录只剩 `.video.json` 时 `LibraryRoot.load` 抛 `E_LIBRARY_NEEDS_MIGRATION`，服务在端口监听前退出；两代并存、`.initialized` 缺库文件、JSON 损坏、`version` 高于支持值同样拒绝加载，**绝不用空库覆盖**。
- 实体 ID 统一为 `md5(idPrefix + "/" + 库内相对路径)`：系列 = 目录名，季 = `系列/季`，集 = `系列/季/文件名`。相对路径各段 trim、POSIX `/` 分隔、整体 NFC，不做大小写折叠。id 只在 `LibraryRoot.makeId()` 里算，出现第二处 `createHash('md5')` 就是 bug。
- 库前缀 12 位小写 hex，写在库文件里并随片库搬走；`loadAll` 检测到两个库同前缀（整库复制）时直接报冲突，两个库都不索引，用 `pnpm server cli library reset-prefix --root <副本> --apply` 修复。
- 库文件**不存绝对路径**：`series[].path` 在 v2 删除，DTO 的 `path` 由 `readers` 用「库根 + 系列目录名」派生；`mergedImageOrder` 存图序键 `"<idPrefix>/<系列名>/<图片引用名>"`，读取时由门面解码成绝对路径。
- **加载时机只有两处**：服务启动（`server/cli/server.ts`，监听端口之前）与 `dir add|set|del`（改完白名单后调 `LibraryRoot.loadAll`）。扫描路径（`Series.getAllSeries()`）只读已加载实例，**不再 loadAll**：不要为了「新根没加载」重新解析全部库文件；但也不能对未加载的根抛错——用 `LibraryRoot.isLoaded()` 跳过，否则「目录还在、库没加载」（盘符离线、旧格式库等待迁移）会让 `GET /data/series` 直接 500。
- 有不可用根（未加载或目录不存在）时**跳过 `normalizeMergeRelations()`**：本次没扫到不等于已删除，规范化会把指向离线库的 `mergedIds` / `hostSeasonId` 清掉并落盘，盘符恢复后无法找回；悬空值交给读取层兜底。
- 启动同时给每个根 `markHidden(.data)`（幂等，失败只告警）；各根互不依赖，启动时用 `Promise.all` 并行设置，避免串行 `attrib` 子进程拖慢启动。诊断入口 `pnpm server cli library status|scope`；整库复制导致前缀冲突时用 `library reset-prefix --root <副本>`（默认 dry-run，写入需 `--apply --yes` 且要求服务已停）。
- `LibraryRoot.loadAll()` 第一轮 `inspectLibrary()` 的结果可在第二轮加载时传给 `LibraryRoot.load(root, knownPrefixes, inspection)` 复用，避免对同一份大库文件重复读取与校验；两轮之间没有写盘，复用与重新检查等价。`inspectLibrary()` 的 v2 结果带 `hasVersion`：`load()` 只在缺 `version` 的罕见旧文件上重读并补写，正常库不再在装载前为查 `version` 二次读盘（装载本身仍由 `Data.read()` 读一次）。

细节（加载判定表、图序键、前缀冲突修复、开发隔离）见 `docs/modules/server/library-file.md`。

旧库迁移由**一次性脚本** `scripts/migrate-library.ts` 完成（`--stage data|images`）。`dir add` 遇到旧格式库只登记白名单、不刷新（刷新会被门禁拦下），这是迁移前的预期行为。脚本执行 + 验收后删除，旧格式概念随之消失；细节见 `docs/modules/server/library-migration.md`。

### 路径授权

所有 series、season、episode 和媒体/图片资源都必须位于允许根目录内。`Common.isAllowedDirectory()` 会解析真实路径，已存在资源直接使用 `realpath()`；不存在的叶子路径逐级寻找最近的可解析祖先，再拼回缺失部分，用于阻止符号链接或 Windows Junction 绕过白名单。

授权判断使用 `path.relative(root, target)`，只有目标等于根目录或相对路径未逃逸到 `..` 且不是绝对路径时才允许。新增文件写入、配置文件或资源路由必须复用该判断，不要仅依赖字符串前缀。

`isAllowedDirectory()` 还**按路径段拒绝内部目录**（`.data` 库文件/备份/idmap、`.trash` 换源下来的旧文件）：它们在根目录内，但属于服务端内部数据，`ImageController` / `VideoController` 与所有写入口共享这一道边界。`.img` 虽是点目录，却是用户的图片库，**必须在可读可写范围内**——不要把判断写成「所有点目录」。`src/library/paths.ts` 的 `assertUserWritablePath()` / `assertUserReadablePath()` 供新增读写入口统一调用；写入目录还要用 `assertWritableDirectory()` 过一遍 realpath 白名单。隐藏属性只防误触，不是安全措施。`ImageController` 的 `checkDirectory()` 注入转换一次 `stat` 同时确认是普通文件并返回 `{ path, size }`，`getImage()` 直接用该 size 并流式返回，不再对同一路径二次 `stat`。

### Data JSON 持久化

`data/data.ts` 的 `Data<T>` 负责 JSON 配置的读取、内存代理和写盘：

- 相同规范化配置路径在进程内只保留一个 `Data` 实例，避免多条保存队列同时写同一文件。
- 首次构造立即保存一个 `doRead()` Promise；`read()` 始终返回同一份代理数据。
- 对象和数组通过递归 Proxy 包装，`push()`、属性赋值和删除等嵌套修改都会 `markDirty()`；`WeakMap` 确保同一原始对象只生成一个代理。
- 新值与旧值相同时不增加 revision，避免无意义写盘：代理先做 `oldValue === value` 同引用短路，再调 `isEqual()` 深比较（原地改写后把同一数组/对象回写很常见）。
- `server.dataFileSaveDelay` 控制防抖时间，默认 500ms；对应环境变量为 `SERVER_DATA_FILE_SAVE_DELAY`。连续修改重置 timer 并合并写盘。
- `Data.save()` 等待已排期的防抖写盘；`Data.flush()` 取消防抖定时器立即写盘并等待调用时 revision 落盘。若 flush 时已有写盘在途：在途覆盖当前版本则共享等待；版本更新则置 `flushPending`，写盘完成后立刻续写下一轮，不再等防抖窗口。

实际写盘始终先把当前 JSON 快照写入同目录 `<DATA_FILE>.tmp`，再用 `rename()` 替换正式文件，避免进程中断留下半截 JSON。启动读取时如果存在临时文件：有效 JSON 会被提升为正式文件；损坏临时文件会被删除，并保留已有正式配置；两者都没有时写入调用方提供的默认值。

每个 Data 实例同时只执行一个写盘任务。`revision` 表示当前内存版本，`savedRevision` 表示已确认落盘版本；写入期间产生的新 revision 会安排下一轮保存。`save()` 返回的 Promise 只在调用时对应 revision 已落盘后完成，较新版本的 waiter 不能被旧快照提前 resolve。写入失败只 reject 本轮已覆盖的 waiter，后续显式 `save()` 再启动重试，不能增加无限后台重试。

代理修改会自动安排延迟保存，但 controller 的成功响应必须在领域对象更新后调用 `waitDataSave()`。Season 和 Episode 的 `waitDataSave()` 逐级转发到所属 Series 的 Data 实例，保证接口返回成功时当前版本已经持久化。`Series.waitDataSave()` 默认走 `library.flush()`（立即落盘，交互写响应不再固定等待防抖窗口）；扫描循环内部的 `Season.getAllSeasons()` / `Episode.scanEpisodes()` 末尾显式传 `{ flush: false }`，继续走 `library.save()` 防抖合并写盘，避免逐季触发整库重写。`Series.scanAll()` 每根对账、`Series.updateSeries()` 末次保存、`LibraryRoot.flushAll()`（退出前）、目录白名单写入与 settings/downloads store 也使用 `flush()`。`save(false)` 是无等待强制标脏，仅在明确不需要等待结果的内部场景使用。

### 实体缓存与异步属性

`Series`、`Season`、`Episode` 分别维护按 ID 索引的静态实例 cache。构造函数命中同 ID 时直接返回已有对象，确保同一资源在进程内只有一个领域实例。初始化失败时必须从 cache 删除该实例，否则后续读取会永久复用 rejected Promise。

领域类实现 `ServerToPromise<T>`：`id`、`path`、`title`、`sort` 等属性都是从初始化 Promise 派生的 Promise。三者继承 `data/entity.ts` 的 `Entity<S, V>`（`S` 为配置形状，`V` 为对外 DTO），用 `field()` 按需派生并缓存字段 Promise，调用方仍可并行等待多个属性。**配置值与对外值不一致的字段必须声明在子类的 `readers` 映射里**（系列 `images` 的排序与路径拼接、季/集的绝对路径），不要只写在 getter 中：`getValue()` 通过 `collect()` 统一取值，映射缺席时 DTO 会漏出 `{ path, sort }` 这类存储结构。写操作使用 `write()` 覆盖或 `mutate()` 原地修改，两者都会让对应字段缓存失效；配置被原地改写（刷新、重新解析默认值）后调用 `invalidate()` 重新派生，Series/Season 会同时重建季/集关系 Promise。子级关系在构造时即开始派生，缓存回收等清理路径依赖这一时机。

- `getPromise()` / `getConfig()` 暴露实体初始化及其配置对象。
- `getValue()` 等待全部属性并返回普通 DTO；Series/Season 的完整版会递归装配子级。
- `getValueOmitSeasons()` 和 `getValueOmitEpisodes()` 避免为列表接口不必要地递归读取子级。
- `GET /data/series` 用 `Series.getValueForIndex()`：系列摘要 + `seasonEntries`（季摘要，含 `seriesId` / `seriesTitle` / `cover` / `imageCount`，不含 episodes）。**字段刻意不叫 `seasons`**，也禁止用列表摘要构造 `Season` 实例；需要完整季时走详情或季详情接口。
- `toJSON()` 只提供便于诊断的实体描述，不是 API DTO。

cache 删除必须级联：删除 Series 时删除其 Season/Episode，删除 Season 时删除其 Episode；全量 clear 同时让 `Series.isIndexed` 回到 false。新增实体类型或父子关系时必须维护对应清理路径。

### Series 扫描与整理

`Series.getAllSeries(forceRefresh)` 是根扫描入口：

1. `isIndexed` 为 true 且未强制刷新时，直接返回实例 cache 的数组副本，不重复遍历磁盘。
2. 遍历允许根目录，跳过不存在或不是目录的配置项。
3. 使用 `fs.readdir(..., { withFileTypes: true })` 选择普通目录；符号链接才额外通过 `isDirectory()` 判断，以兼容链接目录。
4. 构造并等待每个 Series 初始化。
5. 用当前扫描 ID 删除根目录配置中已不存在的 series，并级联回收同一根目录下的失效实例 cache。
6. 等待配置保存完成，最后设置 `isIndexed = true`。

同一时刻只允许一轮全量扫描在途（静态 `Series.scanning`）：扫描未完成且 `isIndexed` 仍为 false 时，普通 `getAllSeries()` 共享在途 Promise 并各自拿到数组副本，不重复遍历全部根；`forceRefresh` 会等在途扫描结束后自己重扫一次，保证看到最新磁盘；扫描失败或结束后清空在途标记。不要把共享结果直接暴露给调用方原地修改。

Series 初始化会验证数据文件和系列目录都在允许范围内，然后从所属根目录的 Data 实例找到或创建配置。Series / Season / Episode 的初始化校验都用一次 `fs.stat` 同时判断存在与类型，并与 `isAllowedDirectory()` 并行执行（不再分三次串行 `access`/`stat`/`realpath`）。新 series 默认使用目录名作为 name/title，date/types 为空、status 为 0、description 为空，并初始化 images/seasons 数组。

图片统一放在 `<系列>/.img/`，配置只存引用名（`.img/cover.jpg`）与 sort，对外 `images` 按 sort 排列并拼成绝对路径。**扫描不再枚举 `.img` 新增引用**：只移除「不以 `.img/` 开头」或「文件已不存在」的失效引用并排序；`.img` 不存在视为无图，不报错。绑定必须是显式的——一旦自动登记，季图会混进系列图集，「未引用」状态也就不存在了。

`updateImages()` 用调用方给出的有效引用重建并从 1 排序（全无效时保持原配置）；`addImages()` 校验存在性与扩展名后追加到当前最大 sort 之后，已存在的引用与批次内重复项直接跳过；`removeImages()` 按引用删除并把剩余项重编号。**落库前不能 `path.basename()`**——那会把 `.img/cover.jpg` 截成 `cover.jpg`，表现为拖动后排好的图消失。`filterImageRefs()` 只接受 `.img/` 的直接子文件（绝对路径、`../`、子目录、系列根目录旧引用一律无效），季图集复用同一套校验。校验先做纯字符串的格式、去重与扩展名过滤，再用一次 `readdir(.img, { withFileTypes: true })` 批量确认候选是否存在（`.img` 不存在或不是目录直接返回空）；普通项以目录列表为准，符号链接项仍走 `access` 保持「断链无效」；权限等列目录异常回落到逐条 `access`。输出仍按入参顺序去重保序。

`getImageLibrary()` 枚举 `.img` 目录返回文件与引用情况（系列排序、哪些季引用），供图片选择器展示未引用文件；它和扫描一样跳过点开头的临时文件与非图片扩展名。图片只回收引用、不删文件。

统一图序（`updateImageOrder()`）写回子序时按「最终名次 + 该实体自己的引用集合」排：`applyExplicitOrder()` 会按路径去重，同一张图同时被系列与季引用时只剩一个 owner，从去重结果反推会把另一侧写成空数组。脱离合并（`detachSeries()`）清理主系列图序时要同时覆盖成员的**系列图与季图**。

Series 还负责 title、description、date、types、status 更新。`addTypes()` 按追加语义写入并对已有项去重（重复提交同一批类型不会产生重复值）；`removeTypes()` 删除匹配项；输入范围与 operation 合法性由装饰器 controller 校验。`updateTitle()` 会先去首尾空白，空字符串按默认标题（系列目录名）落库，与 `resolveTitleConfig()` 的 `config.title || name` 保持同一规则；Season 与 Episode 的 `updateTitle()` 同理，分别回落到季目录名与文件名去扩展名。

### Season 与 Episode 扫描

`Season.getAllSeasons(series)` 扫描 series 的直接子目录和指向目录的符号链接，并跳过所有点开头的目录（`.img`、`.data` 不能变成季）。每个 season 从所属 series 的嵌套配置读取或创建：ID 来自 `series.makeId(季目录名)`，默认 sort 为现有最大值加 1，path 保存目录名，title 默认目录名，episodes 默认为空。结果按 sort 升序返回。初始化完成后只对 `Season.cache` 命中（复用已有实例）的季调用 `invalidate()`；新建实例的构造函数已启动季/集扫描，再无条件 `invalidate()` 会重置 `episodePromise` 触发第二次全量集扫描。

**系列资料里的四项是「主季」的投影**：`Series.mainSeasonId` 只存指针，系列自己的简介/日期/类型/状态是**默认值**，读取时由主季逐字段覆盖（规则在 `data/main-season.ts`）。**标题不投影**：系列标题与季标题互相独立，页头、首页卡片、导航一律用系列自己的标题，`PUT /series/:id/title` 永远写系列自身、不转发主季（`profileTarget()` 只管其余四项）。四件事不要做错：① 不要在任何写入路径（同步、创建、切换）去改系列那四个字段——否则删掉主季后恢复不了原数据；② 季字段写完必须让父系列失效投影缓存（`Season.write()/mutate()` 已统一通知 `invalidateProfile()`，不要整块 `invalidate()`，那会重建季关系）；③ 没有主季时系列字段就是权威数据，编辑照常写系列自身（`SeriesController.profileTarget()` 分流），**不要**因为「没有主季」就拒绝写入；④ 不要给标题加任何「等于目录名/系列名就视为默认」的特判——那条规则已随标题退出投影一并删除，候选判据 `hasSeasonProfile()` 也只算四项。**主季可以指向合并成员系列的季**（合并只是展示聚合）：归属按 `mergedIds` 走一层（`ownsSeason()`），投影按同顺序解析（`resolveMainSeasonSource()`），写入落到成员季自己的文件；跨系列时 `Season.write()` 通知不到主系列，必须走 `data/main-season-hold.ts` 的登记表（`setMainSeason()` / `getMainSeason()` 登记，「写季」时通知），否则合并页页头会停在旧值。`FieldReaders` 允许返回 Promise（`entity.ts`），跨系列解析就是靠这个接进 `field()` 的。

**季级元数据的默认值只在内存里补，不因为扫描写盘**（只有用户改动字段才落盘）：`description=''`、`date=[]`、`types=[]`、`status=0`、`images=[]`、`subjectIds=[]`（`normalizeSubjectIds()` 只留正整数、去重保序）、`asEntry` 缺省按「`subjectIds` 非空」派生、`hostSeasonId=''`。独立季不「属于」谁，读取层会清掉 `hostSeasonId`；指向自身或非独立季的值同样回落空串。**派生只发生在这一处**，前端与编排层只读 `asEntry`。

季资料与条目归属的细节见 `docs/modules/server/season-profile.md`。

扫描完成后，Season 会从配置数组删除磁盘上已不存在的季，并级联回收属于当前 series 的失效 Season/Episode cache，然后等待所属 Data 保存。回收只遍历 `Season.cacheIdsBySeries`（构造时按系列登记的 WeakMap）里本系列的 id，不遍历全局 `Season.cache`。

`Episode.getAllEpisodes(season)` 只接受普通文件且扩展名在视频白名单内，并跳过点开头的临时文件（`.upload-*.part`、`.replace-*.part`）；其他文件、目录和链接文件不会登记。构造/失效自动触发的集扫描改走 `Episode.queueAutomaticScan()`，全局最多 4 个并发，避免数百个季同时占满 libuv 线程池；显式 `getAllEpisodes()`（刷新、上传落位、测试）仍立即执行、不限流。自动扫描按 FIFO 排队；`Season.episodes` 在扫描尚未结束时调用 `Episode.prioritizeAutomaticScan(season)`：正在排队或尚未入队的本季任务被移到队首（下一个空出名额立即执行），正在执行属于本轮，已结束不重扫，不会产生重复扫描。列表摘要 `getValueForIndex()` 不读 `.episodes`，首屏只等系列/季配置，集扫描在后台按 4 并发补齐。新 episode 的 ID 来自 `season.makeId(文件名)`，sort 为当前最大值加 1，path 保存含扩展名的 basename，extension 从文件名读取，title 默认不含扩展名的 basename，`sourceId` 缺省为空串（来源未知，本地上传落位后补写 `upload`）。结果按 sort 升序返回。

扫描完成后，Episode 会删除配置中已不存在的剧集、回收当前 season 下失效的 Episode cache，并等待所属 Series Data 保存；清理后剩余配置按原 `sort` 顺序重排并连续重编为 `1..N`（经缓存实例的 `rewriteSort()` 写回并失效字段缓存，同一轮扫描返回的 DTO 已带新序号，无实例的配置行直接改 `sort`），避免删文件或改名留下空洞后新集继续向上累加、没有集号的行从 13 这类中间值开始显示。`episodeNumber` 不在这里自动补写，仍只能来自官方同步或手动设置。回收只遍历 `Episode.cacheIdsBySeason`（构造时按季登记的 WeakMap）里本季的 id，不再为每一季扫一遍全局 `Episode.cache`。文件系统新增、删除或重命名不会由普通缓存读取自动完整发现，必须通过刷新流程对账。

### 查找与刷新

`getSeriesById()`、`getSeasonById()`、`getEpisodeById()` 都优先检查实例 cache，但返回前仍重新验证路径授权和文件/目录存在性；失效对象先从 cache 删除。未命中时从上级扫描入口逐层查找，最终不存在则抛出 `NotFoundError`。

`Series.updateSeries(seriesId?)` 是刷新入口：先从缓存中删除已不在授权目录内或在磁盘上已不存在的实体，然后强制重新扫描全部根级 series。未指定 ID 时刷新所有 series 配置、图片、season 和 episode；指定 ID 时根级仍会对账，但只对目标 series 执行 `refreshConfig()` 和完整子树扫描。最后按 Data 实例去重并等待相关配置保存。

刷新流程每个系列只扫描一轮：`refreshConfig()` 只重读配置并失效系列字段/主季资料源，不调用会另起后台 `Season.getAllSeasons()` 的 `invalidate()`；`refreshSeasons()` 显式重扫季并把结果登记为 `seasonPromise`，随后对每个季等待 `season.episodes` 复用重扫已启动的那一轮集扫描（缓存季由 `invalidate()` 重置、新季由构造启动）。不要再在刷新、上传落位、换源、下载落位或新建季流程里调用 `Episode.getAllEpisodes()` / `Season.getAllSeasons()` 重复扫描，这些流程直接读取 `updateSeries()` 后的 `series.seasons` 与 `season.episodes`。

普通 GET 读取优先使用 `isIndexed` 与实体 cache，不承诺实时感知外部文件系统变化。新增、删除或重命名媒体后应调用全量或单 series 刷新接口，不要在每个读取接口强制全盘扫描。

### 排序与并发更新

Season 排序由所属 Series 的 `seasonSortQueue` 串行处理，Episode 排序由所属 Season 的 `episodeSortQueue` 串行处理。任务真正开始时才解析目标实例，避免并发请求携带过期位置覆盖前一个更新。

排序接口的 `sort` 参数语义是**目标位置**：`doUpdateSeasonSort` / `doUpdateEpisodeSort` 按当前 `sort` 推导同级顺序、把目标项移到 `1..同级数量` 内的目标位置，再把整组 `sort` 重编号为连续的 1..n，最后用 `splice` 原地重排内存数组。不要退回“只平移区间内其它项”的实现：它既不能修正历史 `sort` 空洞，也会让接口继续返回旧顺序，表现为刷新后排序回退。

内存数组必须与 `sort` 保持同序，`getAllSeasons()` / `getAllEpisodes()` 只在初始化时排序一次；排序后不重排数组会导致 `GET` 返回旧顺序，并使后续拖拽算出的目标位置与当前顺序错位。不要绕过父级队列单独改一个 `sort`，否则会产生重复或空缺位置。

内部 `sort` 是 **1..N 的连续顺序号**，不承载「第几集」的语义。独立的 `episodeNumber?` 保存可为小数的集号，`episodeNumberEnd?` 是合并集覆盖到的最后一集（缺省或 ≤ 起始值即单集，读取与写入各归一化一次）；未设置时界面只显示季内序号，设置新数字由 `Season.updateEpisodeNumbers(updates, ends)` 在排序队列里插入现有顺序。**未设置集号的集不会被自动补数字**（插入集号时不再固化旧位置）：集号只能来自官方或用户手动设置，否则对不上剧集的额外视频会凭空变成「第 N 集」。`ends` 里的项才写区间，其余集按单集处理（清掉旧区间）；手动改集号不走 `ends`，因此一次编辑就把区间清掉。`PUT /episode/:episodeId/number` 接受非负有限数字或 `null`（清空），返回整季剧集 DTO。整体覆盖顺序使用 `Season.rewriteEpisodeOrder(ids)`，它按 `1..n` 重编号并原地重排数组，未列出的集追加在末尾；传入不属于本季或重复的 id 会在写入前整次抛错。不要循环调用 `updateSort`。

### 合并关系（mergedIds）

合并关系只存在主系列的 `mergedIds` 上，被合并系列不保存反向引用——脱离只改一处，不会两侧不同步。数组顺序是语义数据（叠层顺序与详情页季分组顺序），不要排序或去重后丢失顺序。

`src/utils/merge-groups.ts` 的 `normalizeMergeGroups()` 是唯一收敛点，在 `getAllSeries()` 扫描末尾执行，保证三条不变式：成员存在且不为自身且不重复；一个系列最多属于一个主系列（被多个主系列声明时先到先得）；不允许链式合并（成员的成员被展平转移，原列表清空）。因此「A 持有 B、B 持有 A」会自然消解，不需要单独的成环检测。

- 合法性依赖「全量系列是否存在」，只能在扫描期判断；不要在 `Series` 初始化时校验 `mergedIds`。
- 规范化必须逐项比对、只写回真正变化的系列，否则每次扫描都会产生磁盘写入。
- 对外接口是 `POST /series/:seriesId/merge`（body `{ memberId }`）与 `DELETE /series/:seriesId/merge/:memberId`，返回 `SeriesMergeResult { main, member? }`，DTO 里 `mergedIds` 排在 `types` 与 `status` 之间；参数模式在 `src/schema/series-merge.ts`。
- 合并是**纯展示层聚合**：不搬迁文件、不搬迁季，成员系列的季仍归属自己，标题编辑/集排序/播放路径都走原系列。

### 合并组的跨系列排序（mergedSeasonOrder / mergedImageOrder）

单个系列的 `sort` 只在系列内部有意义，表达不了「成员 B 的季排在成员 A 的季前面」。因此合并组的最终顺序单独记录在主系列上，与 `mergedIds` 同属主系列、脱离后自动失效：

- `mergedSeasonOrder`：季 id 数组；`mergedImageOrder`：**图序键**数组，形如 `"<idPrefix>/<系列目录名>/<图片引用名>"`。键用库根一拼就是绝对路径，换机器不失效；数据层用 `LibraryRoot.encodeImageOrder()` / `decodeImageOrder()` 编解码，业务代码只看到绝对路径。
- 数组只记录用户定义过的顺序，未覆盖的季/图片按默认顺序（主系列在前、成员按 `mergedIds`）追加在末尾，新增季与新合并的成员都不需要迁移；历史配置缺字段时补空数组，不写盘。
- 端点：`PUT /series/:seriesId/merge/seasons`（body `{ seasonIds }`）与统一图序 `PUT /series/:seriesId/images/order`（body `{ images }`），都返回落库后的完整顺序；`PUT /series/:seriesId/merge/images` 保留为兼容别名。参数模式在 `src/schema/{series-merge,images}.ts`，数组元素非空，**空数组合法**（清空显式顺序）。
- 统一图序的池子是「系列图 + 各季图 + 合并成员图」，写回三处：主系列 `mergedImageOrder`、每个系列自己的图集子序、**每个季自己的图集子序**。漏掉第三处，季图拖到最前后离开详情页就回到旧顺序。
- 写入顺序由 `Series.rewriteMergedSeasonOrder()` / `updateMergedImageOrder()` 完成，必须两点：季 id 不属于当前合并组或重复时整次 `ApiError` 拒绝（图片路径则跳过，因为可能是外部删文件后的旧快照）；写完后把**每个系列**自己的季 `sort` 重编为该顺序中的子序并原地重排数组——这是「脱离合并不影响单系列顺序」的唯一保证。季排序与单系列排序共用 `seasonSortQueue`，不能绕过队列。
- 合成规则只有一份实现：`shared/series-order.ts` 的 `applyExplicitOrder()`（显式优先、未覆盖追加、不修改入参）。前端渲染必须调用同一函数，否则刷新后顺序会变。
- `mergeSeries()` 清空被并入系列自己的顺序记录；`detachSeries()` 从主系列剔除属于该成员的季 id 与图序键，避免成员重新合并时带着旧位置复活。

### 数据接口边界

- `DirectoryController` 负责允许根目录读取和设置。
- `LibraryController` 提供 `GET /data/library/id-map`（合并各库 `.data/idmap.json` 返回哈希映射，是 `.data` 对 HTTP 的唯一读例外；没有映射时 404）、`GET /data/library/roots`（允许根目录的 `{ index, path }` 选项，新建抽屉选根用）与两个创建接口。**不要**在这里加读库文件或写备份的接口。
- `UploadController` 负责上传会话与分片（`POST /upload/sessions`、`GET|DELETE /upload/sessions/:uploadId`、`PUT /upload/sessions/:uploadId/chunks/:index`），见 [docs/modules/server/upload.md](../docs/modules/server/upload.md)。**目标只能由 `seasonId` / `seriesId` / `replaceEpisodeId` 反查**，解析后必须 `assertWritableDirectory()`（内部目录 + realpath 白名单，只判 `.data` 不够）并在**落位前再判一次**——会话能活 30 分钟，目录中途被换成链接只能在写之前发现。`.part` 一律 `lstat` 要求普通文件（防符号链接被 rename 进库）。会话只存内存（重启后 410），磁盘只留点开头的 `.part`。分片接口的请求体是 `octet-stream` 裸流，`koa-body` 不解析、直接读 `ctx.req`——不要为了它关掉全局 `body()`。
- **换源是同一链路的分支**：会话带 `replaceEpisodeId` 时走 `src/upload/replace.ts`，不是新增集。因为 `episode.id` 由文件名派生，换源必然改 id，**必须同时做三件事**：新文件落位（季内重名加 `-2` 后缀，绝不覆盖别的集或旧文件）、旧文件移入库根 `.trash/episodes/`（不自动清理；目录带隐藏属性，清理走 `GET/DELETE /data/library/trash`，前端在设置页「回收站」）。**清理接口的参数走查询串**（`?root=&names=`，`names` 可重复）：`koa-body` 默认不解析 `DELETE` 的请求体，不要为一个接口把 `DELETE` 加进全局 `parsedMethods`、向 `.data/idmap.json` 追加 `old→new` 并把 `idMapPatch` 随响应返回。旧行的 `title` / `kind` / `sort` 要显式搬到新行——扫描只会在末尾插一个默认值行。同一集同一时刻只允许一个换源会话（`replaceOwners` 占位，第二个 409）；进程重启留下的 `.replace-<集 id>.part` 在没有活会话时按垃圾清掉，否则新会话首片会因偏移不符被 409。
- **容器识别用 `file-type`**（`src/upload/container.ts`）：不要退回手写 magic bytes，那只能认出「四个字节像 EBML」，认不出「是不是真的 Matroska」。头部 4100 字节用 `read-chunk`（上游 README 针对文件开头片段的推荐用法）读取后调用 `fileTypeFromBuffer()`；**不要手写 `fs.open()`/`read()` 代替成熟读取库**，也不要改回 `fileTypeFromFile()`——`file-type` v22 的 `fromFile` 通过 `importAtRuntime('strtok3')`（带 `@vite-ignore`/`webpackIgnore`）取 Node tokenizer，打包后生产目录没有 `node_modules` 会报 `ERR_MODULE_NOT_FOUND` 并被吞成 `null`，表现为所有合法 MP4 都判容器非法。只映射白名单内的四组 MIME，其它视频类型按「认不出」拒绝。图片仍走 `inspectImage()`（`file-type` 的 `fileTypeFromBuffer()` 嗅探 + `image-size` + 像素上限，头部用 `read-chunk` 读取，不再手写 magic bytes 或 `fs.open()`/`read()`，嗅探/校验函数为 async 需 `await`），格式与 `allowedImageExtensions` 对齐。文件路由（`ImageController` / `VideoController`）带 `X-Content-Type-Options: nosniff`，不要让浏览器按内容改猜类型。
- `SeriesController` 负责列表、详情、刷新及 series 可编辑字段、合并关系与图片库：`GET /series/:seriesId/images`（`.img` 文件与引用情况）、`PUT /series/:seriesId/images/order`（统一图序）、`PUT /series/:seriesId/images/:operation`（系列图集 add/remove/set，入参是 `.img/` 引用名）。季图集是 `PUT /season/:seasonId/images`（空数组 = 解绑，非法引用整次 400）。
- series 的 title、description、date、status 字段端点保持「一个字段一个接口」，公共流程由 `SeriesController.commitSeries()` 统一完成「取实体 → 写入 → `waitDataSave()` → 日志」，参数模式集中在 `src/schema/series-fields.ts`。新增字段写接口时复用这两处，不要复制流程或另写一套校验。
- `SeasonController`、`EpisodeController` 负责按父级/ID 读取和 title/sort 更新，参数模式分别位于 `src/schema/season-fields.ts`、`src/schema/episode-fields.ts`。季资料 `PUT /season/:seasonId/profile`（字段可选、只写传入项）与归属 `PUT /season/:seasonId/entry`（`asEntry` / `hostSeasonId`）走 `SeasonController.commitSeason()`，参数模式在 `src/schema/season-profile.ts`；两者都返回完整季 DTO，前端整体替换本地字段。三者共用的约定是：参数模式集中在 `src/schema/`（不写进装饰器）、`@Validate()` 只负责解析与校验、控制器不重复实现校验规则。
- 标题端点（series/season/episode）在写入后返回 `ctx.Success(实际标题)`：空标题会被数据层还原为默认标题，前端依赖该返回值同步本地值。不要改回返回 `null`。
- request body 通过 `@Validate()` 校验；路由 ID 通过 `@Inject()` 注入，operation 在注入时额外使用 `validateOperation` 转换并校验。
- 修改接口在领域对象更新并 `waitDataSave()` 后记录 `ctx.log.info()`，再返回 `ctx.Success()`。

数据层新增功能应先确定配置归属和资源事实来源，再扩展领域对象和装饰器 controller。不得从 controller 直接修改 Data 代理内部结构，也不得在未完成持久化时对外报告修改成功。

## Bangumi 数据同步

`src/integrations/` 把 Bangumi 元数据与本地目录整合，代码分层与规则细节见 [docs/modules/server/bangumi-sync.md](../docs/modules/server/bangumi-sync.md)。

- **三段接口**：`POST /data/series/:seriesId/bangumi/{match,preview,apply}`，前两段只读、最后一段才写库。`BangumiController` 只做「取实体 → 调编排 → 记日志」，参数模式在 `src/schema/bangumi-sync.ts`，归属校验在编排层。
- **前端回传的请求缓存只用于本次请求**：`match` 可选 `searchCache`、`preview` 可选 `subjectCache`，由 `normalizeSearchCache()` / `normalizeSubjectCache()`（`sync.ts`）逐项校验后仅在本次编排内使用——命中跳过对应 Bangumi 请求并在 `searchRequests` / `subjectRequests` 上标 `cached: true`，非法项丢弃并照常请求上游；服务端不保存跨请求缓存。
- **季级三段接口**：`POST /data/season/:seasonId/bangumi/{match,preview,apply}`，供季详情页只处理一个季。**不复制编排逻辑**：`readSeasonInput()` 取单季输入，`match` 复用 `runMatch()`（关键词与系列级同口径 = 主系列标题 + 自定义关键词，不塞季标题 / 季目录名）、`preview` 复用 `runPreview()` 后由 `pickSeasonPreview()` 只返回这一季（不带 `series` 段，季级不写系列字段）、`apply` 复用 `applyChangeSet([series], ...)`。季级 `apply` 的请求体就是平铺的一个季（`seasonBangumiApplySchema`，与系列级 `seasons[]` 的每一项共用同一份字段定义），路径与体里的 `seasonId` 不一致直接拒绝——写下去就是改错季。
- **独立检索与条目详情**：`POST /data/bangumi/search`、`POST /data/bangumi/subjects`（`controller/BangumiDiscoverController.ts`，编排在 `src/integrations/bangumi/discover.ts`），供创建系列 / 新建季的抽屉使用——那两条流程还没有 `seriesId`，套不进以系列为中心的三段接口。两个端点都只读，检索按 `rateLimiter.consume('bangumiSearch')` 限流。**季度检索的 `air_date` 必须写成字符串数组** `[">=2026-10-01", "<2027-01-01"]`，对象写法会 400（设计 `03` 3.4 的写法是错的，真实请求已核对）。关键词为空时不要传 `keyword` 字段。细节见 `docs/modules/server/bangumi-discover.md`。
- **图片下载单列一个接口**：`POST /data/series/:seriesId/images/download`，入参只有 `subjectIds`（≤10）与 `sizes`（≤4，`grid` 不可下载）。图片地址由服务端按条目详情解析，**不接受前端传来 URL**——那等于把「只允许 `bgm.tv`」的白名单交给调用方。实现在 `src/integrations/bangumi/images.ts`：域名白名单（https + `bgm.tv` 子域，重定向每跳复检，最多 3 跳）、复用 Bangumi 的代理与 UA、单张体积与像素上限（`server.imageMaxDownloadBytes` / `imageMaxPixels`）、内容嗅探（`file-type`）与 `Content-Type` 双向校验、串行下载、`created / skipped / failed` 三组结果。文件名固定 `bgm-<subjectId>-<size>.<ext>`，扩展名只由嗅探结果决定；先写 `.img/.download-*.part` 再 `rename`。
- **apply 写图集**：`series.images` 与 `seasons[].images` 都是「提供即覆盖，空数组 = 解绑」。引用必须是各自系列 `.img/` 的直接子文件，任一无效**整次拒绝**（`Series.replaceImages()` / `Season.updateImages()`），校验同样排在所有写入之前。下载与引用是两件事：下载只落文件，引用由随后的一次 `apply` 写入，用户取消同步时不会污染图集。
- **同步写季，系列段只有标题与图集**：`apply` 的 `series` 接受 `title`（用户在确认页填写/修改的系列名，写系列自身）与 `images`（主节点图集），`preview` 不返回 `series`。系列标题**不从条目标题推断**：那是季的名字（「XX 第二季」），推断错了会把首页卡片与导航标题一起改掉；缺省/空串表示不修改。首次给某季写上 `subjectIds` 时若所属系列还没有主季，自动把它设为主季；提交空 `subjectIds` 且该季正是主季 → 400（撤销只能删季目录）。
- **apply 写季资料与归属**：`seasons[]` 支持 `title / description / date / status / types / subjectIds / asEntry / hostSeasonId`。顺序固定：`updateProfile()` → `updateEntry()`，且**归属校验在任何写入之前完成**（`updateEntry()` 自己也会校验，但那时资料已落盘，会留下半套状态）。`asEntry` 只写 `true`（独立，清空挂靠）或 `false`（并入指定季）；缺省不动归属。
- **preview 每季返回 `profile`**：标题/简介/日期/状态/类型都取自该季首个条目，类型标签按条目缓存、失败只把该季类型留空并附告警。没有绑定条目的季不进入预览——前端只给它「并入」选择器（设计 `02` 5.1）。
- **模块边界**：`bangumi/` 与 `ai/` 互不引用，只共用 `http.ts`。新增外部服务时按同样方式拆目录，不要把第三个服务塞进现有模块。
- **并发可配**：`loadSubjects()`、`searchCandidates()` 与 `runPreview()` 的逐季对齐都走 `mapWithConcurrency()`，上限取设置里的 `bangumi.concurrency` / `ai.concurrency`（1–16，默认 3 / 2）。条目之间可并行，单个条目内部保持串行（剧集分页依赖 offset）；逐季对齐的告警先在各任务内收集再按季顺序并回，提示顺序不受并发影响。`mapWithConcurrency()` 在任一任务抛错后会置位失败标记，其他协程跑完当前任务即退出、不再领取新下标——已经发出的请求无法撤销，但不会在错误已返回后继续消耗上游配额。
- **配置来源**：只读用户设置（`src/settings/store.ts`），`config.yaml` 与 `.env` 都不参与。`resolveBangumiConfig()` / `resolveAiConfig()` 是纯函数，客户端每次从 `readSettings()` 快照解析，不自建缓存；未配置时抛 503 并提示去设置页，不要发出必然失败的请求。旧 `.env` 用 `scripts/migrate-env.ts` 一次性迁移（经 tsx 运行，复用同一套目录规则）。
- **搜索关键词默认只有主系列标题**：`resolveSearchKeywords()` 只用标题（为空回退目录名）；**目录名不默认参与**——它与标题多数时候只差标点 / 全角半角 / 缩写，多搜一轮就是请求数翻倍，真需要时让用户用 `customKeywords` 补。合并成员标题要由 `match` 的 `memberKeywords: string[]` 逐个勾选才纳入（服务端与真实成员标题求交集，未知项忽略）——成员名多数与主系列重合，多一个关键词就多 `页数` 次请求和一份候选 token，但也不能做成「全加/全不加」。`runMatch` 的可选参数收在 `MatchOptions { hint, pages, memberKeywords, customKeywords, onProgress }` 里，不要再加位置参数。
- **搜索页数按次传入**：`match` 的可选 `searchPages`（1–5，默认 1）只影响这一次检索，不写进 `settings.json`。单页固定 **10 条**，`limit` 由本项目显式传给上游（`shared/bangumi-search.ts`，等于加页数功能之前的候选规模；上游搜索单次上限实测 20）——页大小必须自己管控，因为 `offset` 按「页号 × 页大小」算，交给上游默认值步长就会漂。`collectSubjectPages()` 对单个关键词串行翻页，末页判定优先用上游 `total`（取满即停），只有上游不报总数时才把「不足一页」当末页——否则某一页给得偏少就会静默少取候选；分页参数必须拼在 query 上，放 body 会被上游忽略、永远返回第一页。
- **单向通知统一走 `/data/events`（SSE）**：事件名与白名单在 `shared/events.ts`，服务端总线在 `server/src/event/bus.ts`（按类型分发、记住每类最近一次、用 `onCount()` 启停生产者），连接在 `EventsController`。新增事件必须同时进 `EVENT_TYPES`，否则连接上收不到；不要再开第二条 SSE，也不要为「十几秒的请求」加轮询接口。细节见 `docs/modules/server/event-stream.md`。
- **采集循环不进控制器**：系统信息的采样、定时器与广播在 `server/src/system/broadcast.ts`（`SystemInfoBroadcaster` + `bindSystemInfoBroadcast()`），由 `server/cli/server.ts` 在组装进程时接线，靠 `system` 订阅数启停。`controller/` 只放路由——不要在那里挂模块级定时器或采集器，那会把「被扫描到」当成「服务已启动」；同一生产者重复 `start()` 必须只维持一条循环。细节见 `docs/modules/server/system-info.md`。
- **检索进度走事件推送**：`bangumi/progress.ts` 维护 `seriesId → 快照`，`recordSearchProgress()` 写表并广播完整快照，`clearSearchProgress()` 推 `progress: null`（`match` 在 `finally` 里清）。前端按 `seriesId` 过滤，多个对话框并行不串。
- **检索失败要能看见**：`searchSubjects()` 对非 200 / body 无法解析 / 网络失败一律抛 `ApiError`，不要静默返回空页（限流与「没有结果」必须能区分）。`searchCandidates()` 按关键词隔离失败并把原因交给 `runMatch()`：部分失败 → 写进 `warnings`（候选可能不全）照常返回；全部失败 → 抛 502 带每个关键词的原因；全部成功但 0 条 → 才是「搜索无结果」。
- **出网请求的 `Host` 头要带端口**：`src/integrations/http.ts` 用 `target.host` 而不是 `target.hostname`——自建 Bangumi 常跑在 8080 之类，少了端口会被虚拟主机路由判给默认站点。默认端口时两者一致，没有副作用。
- **补充说明（hint）只在有人填时才存在**：`match` / `preview` 的可选 `hint` 由 `normalizeHint()` 归一化（trim 后为空 = 未填写），只在非空时以「附加规则 + 说明正文」拼到 system 末尾，payload 与不带说明时逐字相同。不要把这段规则写进固定提示词，那会让首轮匹配也受影响。`preview` 带说明时每一季都强制走模型（规则确证的是集号，用户否定的是归属）；次数上限在 `hint-limit.ts`（进程内滑动窗口，`shared/bangumi-hint.ts` 定义 5 次 / 10 分钟，match 与 preview 合并计数），超限抛 400 并给出等待秒数，不带说明的请求不计数。
- **排序与集号口径**：Bangumi 的 `ep` 完全不用（跨条目重复、SP 恒为 0）；`sort` 用于规则确证与官方桶顺序，默认只有 `kind === 'main'` 写 `episodeNumber`。唯一例外是补充说明明确要求指定集数（如「序章集数标为第0集」）时，模型在 `numbers` 里给出文件编号到非负数字的映射（`ALIGN_HINT_RULES` 约定，仅 `hint` 非空时追加，可作用于非正片），`parseAlignResult()` 校验后由 `buildSeasonPreview()` 在 AI 生效时覆盖默认集号。**预览顺序先按有效集数（`officialSort`）分组**：有集数的在前并按集数升序（含 `0` 与 `numbers` 指定值；序章指定 0 即排在正片前），无集数的按映射到的官方 `order` 依次排（正片特别篇 → OVA 等独立条目），未匹配文件排末尾；同集数按官方 `order` 保序。落库排序是 1..N 的位置号，统一走 `Season.rewriteEpisodeOrder(ids)`。不要用字符串排序，混排目录会整季错位。
- **预览对齐交给模型**：`runPreview()` 每一季都把「文件 → 官方集」交给模型分析，返回有效 `map` 就以模型为准（整季全判无对应也不再拿规则补配对），模型结果仍要做一次双射校验；`alignByRules()` 只做确证，仅在模型调用失败或没返回有效 `map` 时兜底，不再优先于模型。模型不参与决定播放顺序；模型失败与解析告警写进季级 `warnings`。
- **错误映射**：上游非 2xx 抛 502；拿到响应之前的失败（超时、代理不可用）由 `http.ts` 转成 504/502 并把主机名写进消息——不能让未知异常回落成无消息的 500。状态码一律通过 `Status` 枚举引用。
- **连接复用**：`http.ts` 用模块级 keep-alive agent（`maxSockets: 16`，与并发上界对齐）。串行请求也复用连接，省掉每次 DNS + TCP + TLS 握手；有 CONNECT 隧道时必须 `agent: false`，否则 agent 会另建连接把隧道晾在一边。空闲连接已被 unref，不阻止进程退出。
- **测试**：内联构造数据，不把真实响应或密钥写入仓库；需要真实响应回归时用 `describe.skipIf()` 读 `.cache`，缺失自动跳过。

## 用户设置

`src/settings/` 保存只属于当前用户的第三方服务配置（AI 接口、Bangumi 地址与代理、蜜柑下载源），与随包分发的 `config.yaml` 分开：前者是「这个人用什么服务」，后者是「这台机器怎么跑」。

- **存储位置**：应用数据目录下的 `settings.json`，与全局目录白名单（`<prefix>.video.json`）同一个目录、同一套规则，由 `src/utils/user-data-dir.ts` 的 `getDataDirectory()` 统一解析，不要另写一份。桌面端（`ANIME_VIDEO_DESKTOP=1`）是系统用户目录（Windows `%LOCALAPPDATA%\Anime Video`）；直接运行 server 项目时是服务目录，因此开发态不会覆盖已安装应用的凭据。`ANIME_VIDEO_DATA_DIR` 两种模式都优先，用于测试、多套配置隔离与迁移脚本。**凭据文件必须每次落盘后收紧权限**（`src/utils/private-file.ts` 的 `restrictFileToOwner()`）：落盘是「写临时文件 → rename」，新文件的 ACL/mode 回到默认值；Windows 默认继承父目录 ACL，同机其它账户可读 AI 密钥与 CA 私钥。`settings.json`、`pairing.json`、`certs/*.key` 三处都已接入，新增凭据文件时别漏。
- **接口**：`GET/PUT /data/settings`、`POST /data/settings/{ai,bangumi,download}/probe`，参数模式在 `src/schema/settings.ts`。GET 只返回脱敏视图，密钥仅回显尾部四位，明文不出服务端，也不进日志；探测日志只记 host，代理地址与凭据不落日志。
- **密钥三态**：字段缺省表示不修改，空字符串表示清空，有值表示替换。不要套用「空值恢复默认」的字段约定，否则清空输入框会误删凭据。
- **并发字段**：`ai.concurrency` 与 `bangumi.concurrency` 控制同时发往上游的请求数，默认 2 / 3。边界与默认值只有一份定义：`shared/settings-limits.ts`；服务端由 `normalizeConcurrency()` 夹取并取整，`src/schema/settings.ts` 的校验与设置页的 `el-input-number` 都引用同一组常量。手改 `settings.json` 写出 0、负数或小数时按该函数兜底，不要在调用方各写一套。
- **生效方式**：`readSettings()` 持有进程内快照，`updateSettings()` 写盘后自行更新，读取方不需要清缓存；手工编辑 `settings.json` 不会热加载，需重启服务。
- **下载源（`download.mikan`）的语义与其它段不同**：`baseUrl` **空串 = 恢复默认**（写入时就落成 `shared/download-defaults.ts` 的默认域名，文件里不会存空值），只接受 `https` 且 host 限定 `MikanAllowedHosts` 白名单、不带路径与端口（这个值会拼进真实请求，放开就是 SSRF）；`proxy` 空串 = **直连**，且与 `bangumi.proxy` / `ai.proxy` **互不继承**。默认值与白名单只有 `shared/download-defaults.ts` 一份，设置页与校验都从它取。
- **唯一配置来源**：`src/integrations/` 的 AI 与 Bangumi 配置只从这里读取，`config.yaml` 不再声明这些字段，运行时也不读 `.env`；不要再加环境变量回退，否则设置页的修改会被静默压住。

## 请求处理架构

### 中间件顺序

`cli/server.ts` 当前顺序为：

1. `requestLog()`：生成 request ID、设置 `ctx.log` 和 `x-request-id`，请求完成后记录访问摘要。
2. `error()`：捕获 `ApiError` 和未知异常，映射状态、类型与响应体。
3. `koa-body`：解析请求体。
4. `response()`：挂载 `ctx.Success()`、`ctx.Failed()` 等统一 JSON 响应辅助；方法清单见 `RESPONSE_HELPERS`，`success` 由状态码自行判定，`Ok` / `BadRequest` 只是别名。
5. `hostGuard()`：`Host` 头必须是本机名字（开启 `trustProxy` 时额外接受 `allowedProxyHosts`），挡住 DNS rebinding，详见「Host 校验」。
6. `cors()`：只回显与 API 同主机的来源；放在 CSRF 之前，被拒绝的响应也能带上来源头。
7. `appToken()`：设备配对校验，回环与 `OPTIONS` 放行；`pairing.enabled=false` 时局域网全拒（仅放行 `/pair/status`）。
8. `localOnly()`：`/data` 下的写操作与 `GET /data/settings` 只认本机来源；开启 `trustProxy` 后不再用源地址判定本机，写操作必须 admin token。
9. `csrf()`：来源与 CSRF 令牌校验，必须在路由之前，详见「CSRF 防护」。
10. `decorator.middleware()` 与 `allowedMethods()`：执行自动扫描到的装饰器路由和方法检查。

中间件顺序影响日志、异常和 context 扩展的可用性，除非需求明确涉及全局请求链路，不要调整顺序。`hostGuard()` 必须排在 `cors()` 之前：命中非法 `Host` 时连 CORS 头都不能回，否则跨站页面仍能读到「被拒绝」这件事。

### 装饰器控制器

新增接口必须基于现有装饰器架构，禁止绕过 `koa-use-decorator-router` 手动创建并挂载另一套路由：

- 控制器类使用 `@Singleton()`、`@Controller(ServerRoot.xxx)`；**不要再用 `@Cors()`**，跨域由 `server/middlewares/cors.ts` 统一处理（只回显与 API 同主机的来源，判定复用 CSRF 的 `isAllowedSource()`）。新增控制器默认就在这层保护下，不需要额外声明。
- 方法使用 `@HttpMethod.Get/Post/Put/Delete()` 声明相对路径。
- 需要 Koa context 时使用 `@Context() ctx: Koa.Context`。
- path/query/body 参数优先通过 `@Inject()`、注入转换函数和 `@Validate()` 校验；复杂 body 使用 Zod schema。
- 特殊响应使用 `@ResponseHeader()` 声明固定响应头。
- 普通 API 返回 `ctx.Success(data)` 等统一结构；媒体、SSE、文件流等协议响应按现有接口直接返回或操作 ctx。
- **需要管理权限的接口用 `@AdminOnly()` 就地声明**（`server/decorators/admin-only.ts`，基于库的 `createMiddlewareDecorator`）。`localOnly()` 的规则表按路径匹配、只覆盖 `/data` 下的写操作；`GET` 类敏感接口（如 `/data/images/unused` 的扫描）写不进那张表，也不该把「为什么需要管理权」埋到另一个文件里。判定与文案复用 `requireLocalOrAdmin()`，与规则表同一份。
- **响应码只有两处来源**：成功走 `ctx.<状态>` 辅助方法，失败 `throw new ApiError(Status.xxx, 原因)` 交给 `error()`。控制器/装饰器内不要自己拼 `new Response(...)`、不要直接写 `ctx.status = 4xx`，否则信封与 `content-type` 会和统一通道不一致（前端只认 `text/plain` 的业务原因）。
- **新增 `Status` 成员必须三处同步**：`shared/http-status.ts` 的枚举值、`server/middlewares/response.ts` 的 `RESPONSE_HELPERS`、`server/koa-response.d.ts` 的 `DefaultContext` 声明。`test/server/response-helper.test.ts` 会比对枚举与两张清单，漏一处即失败；确实无 JSON 响应体的协议码（如 204、405）请写进该测试的 `PROTOCOL_ONLY` 并注明原因。

参数校验应在进入数据/HLS 核心逻辑前完成。可复用校验放入装饰器或明确的校验函数；业务不存在使用 `ApiError`/`NotFoundError` 交给 error 中间件，不能在每个接口里自行拼接不同格式的错误响应。

## 访问控制

服务没有账号体系，边界只有「运行服务的这台电脑」和「配对过的局域网设备」。设备权限由**配对码**决定，四层叠加后的效果：

前置反向代理（NAS + nginx）由 `server.trustProxy` + `server.allowedProxyHosts` 控制，默认关闭；开启后回环不再免鉴权，写操作只认 admin token。语义、行为矩阵与 nginx 示例见 `docs/modules/server/reverse-proxy.md`。

| 来源                                 | `GET /data/**` | `PUT/POST/DELETE /data/**` | 敏感 GET（`@AdminOnly`） | `/pair/code`、`/pair/reset` | `/pair`、`/pair/status`            |
| ------------------------------------ | -------------- | -------------------------- | ------------------------ | --------------------------- | ---------------------------------- |
| 本机（回环或本机网卡 IP）            | 放行           | 放行                       | 放行                     | 放行                        | 放行                               |
| 管理码配对的设备                     | 放行           | 放行                       | 放行                     | 403                         | `/pair` 校验配对码，`/status` 放行 |
| 只读码配对的设备                     | 放行           | 403                        | 403                      | 403                         | 同上                               |
| 未配对设备                           | 401            | 401                        | 401                      | 403                         | 同上                               |
| `pairing.enabled=false` 的局域网设备 | 403            | 403                        | 403                      | 403                         | 仅 `/pair/status`                  |

「敏感 GET」目前是：`/data/settings`（回显 AI / Bangumi 配置）、`/data/library/roots`（绝对路径）、`/data/library/entries`（库目录结构）、`/data/series/:seriesId/images`（`.img` 文件名清单）、`/data/images/unused` 与任务查询（清理入口）。它们都用 `@AdminOnly()` 声明，不写进路径表。

要点：

- **权限绑在 token 上，绑不到网段上**。`pnpm server cli pair code` 出只读码，`pair code --admin` 出管理码；客户端提交的只是 6 位数字，不能自己声明要什么权限。所以同网段的人即使能访问接口，也拿不到管理权。
- **关闭配对不等于开放**：`enabled=false` 只影响局域网，回环照常；此时也不再签发新 token（`POST /pair` 直接 403），已配对设备同样被拒。
- **NAS / 无头部署靠管理码**：那台机器上没有浏览器，管理只能从另一台 PC 做。在服务机上执行 `pair code --admin`，在那台 PC 的页面输入即可；权限存在 cookie 里（10 年），之后一直有效。
- **配对码分两个槽，两码互不顶掉**：只读码与管理码各自独立、各自一次性消耗。曾经是单槽——终端里拿到管理码后，只要再打开一次设置页（只读码请求）就把它静默作废，表现成「刚生成的码，输入却提示不正确或已过期，刷新后才好」。消耗时两个槽都查，谁匹配消耗谁。
- **客户端凭据只存在设备上，重装客户端必须重新配对**：安卓壳 `allowBackup="false"`，token 是 WebView 的 HttpOnly cookie（`CookieManager.flush()` 只保证落盘，不跨安装），卸载即清空；服务端 `pairing.json` 不受影响（桌面态在 `%LOCALAPPDATA%\Anime Video`，安装器只删 `{app}`），所以重装客户端后设置页里的「已配对设备」数量仍在，只是那台设备少了凭据。排查时先看这个数：数量没变就是客户端凭据丢了，不是服务端记录丢了。
- **设置页能逐台认设备**：每台显示设备名（安卓壳上报 `Build.MODEL`，浏览器上报 `describeBrowser()` 的结果）、平台、配对时间、最近来源地址，可单台撤销。**不要把它做成「设备指纹免配对」**：Android 上卸载后仍存活的东西（`ANDROID_ID`）不是秘密，一旦当凭据就等于一个不可轮换的长期口令，而配对码是「人在这台电脑前」的唯一证明。
- **例外要显式声明**：`GET` 默认对局域网开放，但会暴露不该给只读设备的东西、或会引导出写操作的读接口，用 `@AdminOnly()` 就地声明（见上表末尾的清单）。判断标准不是「方法是不是 GET」，而是「只读设备有没有消费方、返回里有没有绝对路径 / 凭据 / 文件名」。新增这类接口时加装饰器，不要往 `LOCAL_ONLY_RULES` 里塞正则。
- **`/data` 下没有「客户端自己产生」的写数据**：播放进度、收藏、历史都存在设备本地（前端 `storage` 的 IndexedDB，安卓壳走原生 SQLite），服务端只存片库。所以把 `/data` 的写操作收归本机与管理设备不影响手机。新增写接口默认继承这条规则，不需要单独登记；新增只读接口也默认对局域网开放。
- **升级前的 token 没有 `scope` 字段**，一律按只读处理——它们都是「局域网只能看」时期的产物。要升成管理设备，用管理码重新配对。

## 写操作的限流与磁盘阈值

权限回答「能不能做」，这两层回答「现在做合不合适」：

- **限流**：`src/security/rate-limit.ts` 的 `rateLimiter`（进程内滑动窗口，10 分钟窗口）。上限表在 `shared/security-limits.ts` 的 `RATE_LIMITS` 里按动作登记（新建系列/季 10 次、上传会话 20 次、图片下载 30 次、下载任务 20 次）。**新增写接口必须先在表里登记动作并调用 `consume(action, key?)`**，否则默认不限流；超限抛 `429`，文案由 `RATE_ACTION_LABELS` 拼，带剩余秒数。按动作、按 `key`（如系列 id）分子计数，不要用一个全局计数——「建两个系列」和「下三十张封面」的合理频率完全不同。
- **磁盘阈值**：`src/utils/disk.ts` 的 `assertDiskSpace(target)` 用 `fs.statfs` 的 `bavail × bsize`（不含 root 保留块）比对 `server.diskFreeMinBytes`（默认 2GiB），不足抛 `507`。写入类操作在**开始之前**调用：目录、图片、分片都不要「做到一半才发现没空间」。`statfs` 的 `ENOENT` 不吞——路径错了和空间不足是两回事。
- 两层都必须在**发请求/建文件之前**执行：失败时不消耗上游流量、不留下半个文件。
- **不再新开状态码**：429 与 507 已加进 `shared/http-status.ts` 的 `Status`；前端统一错误提示已经能显示 `message`，不需要额外分支。
- 判定「本机」统一走 `src/security/local-host.ts` 的 `isLocalRequest()`，权限判定统一走 `verifyTokenScope()`，不要再各处手写。

## Host 校验（DNS rebinding）

`middlewares/host-guard.ts` 校验 `Host` 头，判定逻辑在 `src/security/local-host.ts`。

**为什么必须有这一层**：其余防护都建立在「源地址」与「请求来源」上，而 DNS rebinding 能让这两者同时看起来合法——攻击者把自己的域名短 TTL 解析到 `127.0.0.1`，其页面发出的请求源地址就是回环（`appToken()` / `localOnly()` 放行），`Origin` 与 `Host` 又都是攻击者自己的域名（`isAllowedSource()` 里两者相等，也放行）。结果是三层防护被一个域名同时绕过，攻击者可以读片库、读 `GET /pair/code` 的配对码、篡改 AI / Bangumi 配置。

`Host` 头由浏览器按请求 URL 填写，脚本改不了，是唯一露馅的地方：

| 访问方式                        | `Host`          | 结果             |
| ------------------------------- | --------------- | ---------------- |
| PC 用 `localhost` / `127.0.0.1` | 同名            | 放行             |
| PC 或手机用局域网 IP            | 本机网卡地址    | 放行             |
| 用计算机名                      | `os.hostname()` | 放行             |
| Android 模拟器                  | `10.0.2.2`      | 放行（显式别名） |
| rebinding / 反向代理域名        | 攻击者的域名    | 403              |

- 白名单由 `networkInterfaces()` 与本机主机名动态生成，缓存 10 秒（`resetLocalHostnames()` 供测试清缓存）。**不要改成「不校验」或「只校验格式像不像 IP」**：域名同样能被解析到 `127.0.0.1`，只有白名单能分辨。
- `isAllowedHost()` 放行 `10.0.2.2` 不削弱防护：rebinding 的 `Host` 永远是域名，不可能是这个 IP。
- 拒绝时直接写 `403` + `text/plain`，不抛 `ApiError`——`cli/web.ts` 没有 `error()` 中间件，两个服务要行为一致。同时不返回 `Access-Control-Allow-Origin`。
- `cli/web.ts`（静态资源端口）同样注册了 `hostGuard()`：rebinding 能在那台端口上读到 `index.html` 里的 CSRF 令牌，纵深上要一起挡。
- **部署在反向代理之后会让这一层失效**（代理通常把 `Host` 改写或透传自己的域名，且源地址变成回环）。本项目当前是客户端直连，没有这种部署；将来若引入，必须把代理对外暴露的主机名补进白名单，而不是关掉校验。

## CSRF 防护

本项目没有鉴权，任何站点都能直接向本机 API 发请求，因此写操作必须证明「请求来自本应用的页面」。中间件在 `src/security/csrf.ts`，注册在路由之前（`server/cli/server.ts`），分两层：

1. **来源校验**：`Origin`（缺失时退回 `Referer`）必须满足「主机与访问 API 的 `Host` 相同，或两者都是回环别名（`localhost` / `127.0.0.1` / `::1`）」，且端口属于 `web.port`、`web.devWebPort`、`server.port` 或 http/https 默认端口。跨站页面无法伪造这两个头，这是本机服务的实际边界。`Origin: null`、`file://`、扩展协议一律拒绝。
2. **令牌校验**：`GET`/`HEAD`/`OPTIONS` 之外的方法必须带 `x-csrf-token`，否则 403。令牌由 `shared/csrf-secret.ts` 用安装级密钥做 HMAC 签名，无状态、可跨进程校验。

- **令牌随页面下发，不提供令牌接口**：`cli/web.ts` 在每次返回 `index.html` 时把令牌写进 `<meta name="csrf-token">`（模板缓存一次，占位符按请求替换）；Vite 开发服务通过 `injectCsrfHtml()` 走同一个函数，保证开发与发布签出的令牌互认。开一个 `GET /csrf` 等于把钥匙挂在门上，能不开就不开。
- **密钥文件**：应用数据目录下的 `.csrf-secret`（与 `settings.json` 同级），先启动的进程创建、其余进程读取，权限 0600。不要写进 `config.yaml`（随包分发）或提交到仓库；删除后自动重建，代价是旧令牌全部失效、页面刷新即可。
- **非浏览器客户端**（无 `Origin` / `Referer`）来源校验放行，但写操作仍要带令牌：先 `curl` 页面源码取 meta，或直接读密钥文件签名。不要为此加白名单绕过，那会让整层失效。
- **错误响应**：拒绝时抛 `ApiError(403)`，文案分别为「请求来源不被允许」与「CSRF 令牌无效或已过期」。令牌拒绝会补 `Access-Control-Allow-Origin`，前端才能读到原因；来源拒绝不回 CORS 头，跨站脚本读不到任何内容。
- 新增写接口不需要额外处理，中间件按方法统一校验；新增页面模板（例如另开一个入口 HTML）时必须同样注入 meta，否则该页面的写操作会被拒绝。

## 日志规范

接口在合适的业务节点必须使用请求级 `ctx.log`，新增需要业务日志的 handler 应通过 `@Context()` 获取 ctx：

- 成功完成新增、修改、删除、刷新等状态变更后使用 `ctx.log.info()`。
- 长连接建立/关闭、缓存命中等诊断信息使用 `debug`；可恢复异常或被拒绝的重要操作使用 `warn`。
- 已捕获且不会继续抛出的异常需要记录合适级别；继续抛给 error 中间件的未知异常通常不在 controller 重复记录堆栈。
- 使用结构化字段并提供稳定的 `event` 名称，例如 `{ event: 'series.title.updated', seriesId }`。ID、计数、scope、耗时等放在字段中，不要拼进消息字符串。
- 不记录视频 Buffer、图片内容、完整 request body、密钥或其他大体积/敏感数据。

`requestLog()` 已记录 method、匹配路由、status 和 duration；普通只读接口不需要重复输出同一条访问日志。高频 video/image 访问摘要自动降为 debug。模块后台任务使用 `createLogger({ component: ... })`，不要使用 `console.log()` 代替结构化日志。

## 实现规范

### 中文注释

新增复杂逻辑必须及时添加中文注释，说明业务目的、不变量、并发或缓存边界、失败恢复和资源所有权。尤其包括：

- 异步请求去重、Promise 缓存和失败淘汰。
- 定时器、GC、原生对象和后台任务的释放顺序。
- 文件路径安全校验、目录白名单和严格参数转换。
- 数据扫描、配置恢复、并发保存和排序队列。
- SSE/流式响应的关闭、背压或异常处理。

注释解释“为什么”和边界条件，不要只复述赋值或函数名。简单的装饰器声明、直接数据映射和显然的 guard 不需要堆积注释。

### 保持现有功能

所有修改必须保持现有接口路径、响应结构、Content-Type、缓存头、错误状态、数据持久化、媒体输出和并发语义不变，除非需求明确要求改变。实现新功能时优先增加独立模块、字段或路由，不要顺便重构无关 controller、data、TS 缓存或中间件。

修改共享层前必须检查全部调用方。HLS 图片功能不得影响 TS、字幕和主视频；数据更新不得绕过 `waitDataSave()`；接口变更不得把普通 JSON 响应与二进制/流式响应混用。

### 文档同步

每次修改 `server/` 内的接口、控制器、数据模型、中间件、HLS 管理、配置、类型声明、运行方式或测试流程，都必须同步检查并维护本 `AGENTS.md`：

- 优先更新已有章节，记录当前有效架构，不写成按日期堆叠的修改日志。
- 新实现替换旧实现后，删除或修正过时内容，不能保留冲突方案。
- 纯局部实现未改变架构结论时可以不增加条目，但必须确认本文档仍然准确。
- HLS 原生实现同时受 `hls/AGENTS.md` 约束；跨 Node/C++ 修改必须同步检查两份文档。

## 验证要求

服务端修改后至少执行：

1. `git diff --check -- server`。
2. `npx tsc -p server/tsconfig.json --noEmit --skipLibCheck`，确认服务端、共享源码与项目测试的类型通过；只查构建配置时用 `npx tsc -p server/tsconfig.build.json --noEmit --skipLibCheck`。类型检查只跑项目内部文件，不跑 `node_modules` 内的第三方声明：`--skipLibCheck` 跳过第三方 `.d.ts`（例如 `@types/express-serve-static-core`、`thread-stream` 与当前依赖版本不兼容的既有报错），仅该命令临时传入，**不要修改 `server/tsconfig.json` 或根 `tsconfig.json` 写入 `skipLibCheck`**，也不要降低严格选项或缩窄 `include`，项目文件必须保留完整检查与编辑器错误提示。Vitest 单测只转译不做类型检查，不能替代 `tsc`。
3. 数据扫描、配置保存、控制器或公共工具变更时执行 `npx vitest run server/test`。
4. 接口变更时验证成功、参数无效、资源不存在和内部异常路径，并确认日志包含 request ID、event 和必要业务字段。
5. HLS 变更时至少请求 master/media/image playlist、image init、两个连续 TS 和两个图片分片，检查状态、响应头、缓存命中、失败重试及 GC 清理；涉及原生扩展时同时执行 `hls/AGENTS.md` 的构建与媒体验证。

如果验证因本地依赖、原生模块占用或缺少媒体 fixture 无法执行，必须在交付说明中明确记录未验证项和环境原因。

### 日志 transport

API 和静态 Web 入口统一使用共享 Pino logger。控制台与文件输出由同一个 Pino worker 线程中的
`dist/server/log-transport.js` 负责，TypeScript 源码为 `src/log-transport.ts`；即使关闭文件输出，启动前也必须编译。
发布构建还会在根 `dist/server/` 输出声明 `type: module` 的 `package.json`、单独输出 `thread-stream-worker.js`，并通过 Pino 的 bundler path override 让主 bundle 定位该 worker；发布产物不依赖运行时 `node_modules` 中的 Pino 或 thread-stream 文件。`package.json` 不能删除，否则 Node.js 会将仅含动态 import/顶层 await 的 `worker.js` 按 CommonJS 解析，服务 worker 会在启动前退出。
开发模式使用 `pino-pretty.prettyFactory()`，生产模式向 stdout 写入 NDJSON，两种模式都等待输出回调并保留背压。
主线程的 `src/log-destination.ts` 按 `logging.maxQueueBytes` 限制待写及在途记录，默认 4MiB；超过上限丢弃新记录并
向 stderr 报告丢弃数量。不要改回无背压的多 target 分发，也不要把队列字节上限描述为进程 RSS 上限。
transport 复用文件流，合并 `_writev()` 输入，在内存中批量缓冲；文件计数仅在写入回调成功后更新。
日期切换和大小轮转保持每个来源的顺序，重启续写只查询一次最高序号文件的大小。
清理在启动和每日午夜后台执行，`retentionDays: 0` 禁用清理；目录引用和删除任务协调历史记录的写入，首次正常写入不等待清理。
所有文件流常驻监听错误，定时提交和追加失败统一销毁 transport，并确保其他 writer 也释放资源。清理失败仅通过 stderr 告警。
路由只接受固定的 `component`（`app`、`http`、`web`、`hls`）；`source` 只作为受控文件名标识，不能使用 request ID、
HLS ID、URL 或用户输入。静态 Web 正常资源请求不记录，只记录启动、错误、异常请求和关闭事件。关闭处理必须停止接收新连接，
在超时边界内关闭长连接，再调用幂等的 `closeLogger()`。主线程异步排空队列后，通过 `src/log-protocol.ts` 消息让 worker
关闭 Writable，并监听 transport 的 close/error；不要调用同步等待的 `ThreadStream.end()` 或假设它支持 end 回调。
关闭超过 5 秒会终止 worker 并返回失败，API/Web 以非零状态退出；正常自然退出通过 beforeExit 使用相同的异步关闭路径。
flush 不包含 fsync，不承诺断电持久化。内部日志实现、详细生命周期和验证方法见 `src/logging-internals.md`。
修改日志链路后执行两个日志测试文件；`test/log-destination.test.ts` 会编译当前源码并验证实际 Pino worker 和子进程退出。
