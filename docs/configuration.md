# 配置覆盖说明

应用默认配置位于根目录 `config.yaml`，包含 `application`、`runtime`、`server`、`logging`、`web` 和 `hls` 六个一级类目。

## 覆盖优先级

同一个配置项同时存在多种来源时，优先级如下：

1. 启动参数
2. 环境变量
3. `config.yaml` 中的默认值

环境变量使用二级字段、下划线和配置字段组成；启动参数使用一级字段和字段名组成的 `--a-b-c` 格式，字符统一归一为小写，并兼容大写字符。字段名中的驼峰字母会转换为连字符。环境变量依然使用大写下划线格式，例如：

```text
server.dataFileSaveDelay -> SERVER_DATA_FILE_SAVE_DELAY
hls.segmentMinDuration   -> HLS_SEGMENT_MIN_DURATION
```

## 个人凭据

AI 接口与 Bangumi 的地址、密钥、代理、超时**不在 `config.yaml`**，也不读 `.env`：它们只属于当前用户，保存在应用数据目录的 `settings.json`，由应用内「设置」页维护。应用数据目录与全局目录白名单同规则：桌面端是系统用户目录（Windows `%LOCALAPPDATA%\Anime Video`），直接运行 server 项目时是服务目录，`ANIME_VIDEO_DATA_DIR` 两种模式都优先。仓库与安装包里不含任何凭据。

凭据文件（`settings.json`、`pairing.json`、`certs/*.key`）每次落盘后都会把权限收紧到「只有当前用户可读写」（`server/src/utils/private-file.ts`：Windows 用 `icacls /inheritance:r`，POSIX 用 `chmod 0600`）。Windows 下这几个文件默认继承父目录的 ACL，同机其它账户能读走 AI 密钥与 CA 私钥——CA 私钥被读走等于本机 HTTPS 可被中间人。收紧失败只在 FAT32/exFAT 之类不支持 ACL 的卷上发生，不阻断保存。

旧 `.env` 中的 `AI_*`、`BANGUMI_*`、`BGM_*` 可用 `pnpm --filter server exec tsx ../scripts/migrate-env.ts` 一次性迁移（只补空字段，不覆盖设置页已有值；`--dry-run` 只报告字段名）。迁移后 `.env` 不再参与运行，可自行删除。

## Application

| 配置项                       | 环境变量                        | 启动参数                          | 默认值                     |
| ---------------------------- | ------------------------------- | --------------------------------- | -------------------------- |
| `application.executableName` | `APPLICATION_EXECUTABLE_NAME`   | `--application-executable-name`   | `anime-video`              |
| `application.appUserModelId` | `APPLICATION_APP_USER_MODEL_ID` | `--application-app-user-model-id` | `com.wangyige.anime-video` |

`application.executableName` 只用于发布构建脚本生成最终桌面程序文件名，脚本会自动追加 `.exe` 扩展名。

## Runtime

| 配置项                | 环境变量               | 启动参数                 | 默认值                                |
| --------------------- | ---------------------- | ------------------------ | ------------------------------------- |
| `runtime.nodeVersion` | `RUNTIME_NODE_VERSION` | `--runtime-node-version` | `20.19.5`                             |
| `runtime.nodeMirror`  | `RUNTIME_NODE_MIRROR`  | `--runtime-node-mirror`  | `https://npmmirror.com/mirrors/node/` |
| `runtime.nodeSha256`  | `RUNTIME_NODE_SHA256`  | `--runtime-node-sha256`  | 空值，从镜像 `SHASUMS256.txt` 读取    |

运行时安装脚本只支持 Windows 构建，会根据版本和当前架构下载 Node.js ZIP，校验 SHA256 后将 `node.exe` 和许可证复制到 `dist/runtime/`。压缩包缓存在根目录 `.cache/node-runtime/`，不会提交到 Git。可通过 `pnpm run install:runtime` 单独执行。

启动参数支持等号和空格两种写法：

```text
--server-port=4000
--server-port 4000
```

数字配置按数字解析，布尔配置接受 `true` 或 `false`（不合法时保留默认值），数组配置可使用 YAML/JSON 数组或逗号分隔字符串。

## 本地开发端口

发布态默认 `https` + `47823`/`47824`；本地开发要把两者的差异一次性抹平，因此仓库根 `front.cmd` / `back.cmd` 会注入以下变量（外部已设置时保留外部值）：

| 变量                | 开发值  | 作用                                                         |
| ------------------- | ------- | ------------------------------------------------------------ |
| `SERVER_PROTOCOL`   | `http`  | 开发不签发证书，直接走明文，省掉证书准备这一步               |
| `SERVER_PORT`       | `3020`  | 避开机器上常见的 3000 等端口                                 |
| `WEB_PROTOCOL`      | `http`  | 与 `SERVER_PROTOCOL` 保持一致，否则前端会拼 https            |
| `WEB_PORT`          | `3021`  | 与 API 端口连号，且不与发布态 47823 冲突                     |
| `DISCOVERY_ENABLED` | `false` | 不占用发布态发现端口 `47825/udp`，避免与安装版抢端口互相踢掉 |

`47825/udp` 是发布运行时用来被局域网设备发现的端口。发现端口被占用时服务按启动失败处理（不静默跳过），所以开发服务必须让开；要调试发现本身时显式覆盖：`set DISCOVERY_ENABLED=true` 后再执行 `pnpm server`。

该覆盖只作用于通过 `pnpm web` / `pnpm server` 走脚本的本地开发，`config.yaml` 的默认值与发布运行时不受影响。直接使用 `pnpm --filter web dev` 或 `pnpm --filter server dev` 不会经过这两个脚本，需要自行设置这些变量（尤其是 `SERVER_PROTOCOL=http`，否则会按发布态要求证书；`DISCOVERY_ENABLED=false`，否则会占用 47825）。

## Server

| 配置项                          | 环境变量                          | 启动参数                            | 默认值                                                          |
| ------------------------------- | --------------------------------- | ----------------------------------- | --------------------------------------------------------------- |
| `server.protocol`               | `SERVER_PROTOCOL`                 | `--server-protocol`                 | `https`                                                         |
| `server.host`                   | `SERVER_HOST`                     | `--server-host`                     | `localhost`                                                     |
| `server.port`                   | `SERVER_PORT`                     | `--server-port`                     | `47824`                                                         |
| `server.videoConfigPrefix`      | `SERVER_VIDEO_CONFIG_PREFIX`      | `--server-video-config-prefix`      | 空字符串                                                        |
| `server.dataFile`               | `SERVER_DATA_FILE`                | `--server-data-file`                | `.video.json`                                                   |
| `server.allowedImageExtensions` | `SERVER_ALLOWED_IMAGE_EXTENSIONS` | `--server-allowed-image-extensions` | `.jpg`、`.jpeg`、`.png`、`.webp`、`.gif`                        |
| `server.allowedVideoExtensions` | `SERVER_ALLOWED_VIDEO_EXTENSIONS` | `--server-allowed-video-extensions` | `.mp4`、`.mkv`、`.avi`、`.flv`、`.m4v`、`.mov`、`.webm`、`.wmv` |
| `server.dataFileSaveDelay`      | `SERVER_DATA_FILE_SAVE_DELAY`     | `--server-data-file-save-delay`     | `500`                                                           |
| `server.trustProxy`             | `SERVER_TRUST_PROXY`              | `--server-trust-proxy`              | `false`                                                         |
| `server.allowedProxyHosts`      | `SERVER_ALLOWED_PROXY_HOSTS`      | `--server-allowed-proxy-hosts`      | 空列表                                                          |
| `server.imageMaxDownloadBytes`  | `SERVER_IMAGE_MAX_DOWNLOAD_BYTES` | `--server-image-max-download-bytes` | `8388608`                                                       |
| `server.imageMaxPixels`         | `SERVER_IMAGE_MAX_PIXELS`         | `--server-image-max-pixels`         | `36000000`                                                      |
| `server.diskFreeMinBytes`       | `SERVER_DISK_FREE_MIN_BYTES`      | `--server-disk-free-min-bytes`      | `2147483648`                                                    |

`server.trustProxy` / `server.allowedProxyHosts` 是反向代理（NAS + nginx）的开关，默认关闭。开启后：`Host` 白名单额外接受代理域名，且 `localOnly` 不再用源地址判定「本机」——写操作只认 admin 权限的设备，回环也不再免鉴权。PC 直连不要打开；两种部署方式不要混用。部署细节见 `docs/modules/server/reverse-proxy.md`。

通过桌面 EXE 启动服务时，全局视频目录配置文件保存在应用数据目录中；Windows 默认目录为 `%LOCALAPPDATA%\Anime Video`。直接运行 server 项目时仍保存到 `getServerRoot()` 返回的服务目录，与 `settings.json` 同目录。`ANIME_VIDEO_DATA_DIR` 两种模式都优先。媒体元数据不再写在根目录：每个视频根目录下的 `<库根>/.data/library.json` 是唯一运行时库文件；根目录的 `.video.json` 是历史格式，只能由一次性迁移脚本转换，运行时遇到会拒绝启动。

## Web

| 配置项             | 环境变量             | 启动参数               | 默认值      |
| ------------------ | -------------------- | ---------------------- | ----------- |
| `web.protocol`     | `WEB_PROTOCOL`       | `--web-protocol`       | `https`     |
| `web.host`         | `WEB_HOST`           | `--web-host`           | `localhost` |
| `web.port`         | `WEB_PORT`           | `--web-port`           | `47823`     |
| `web.devWebPort`   | `WEB_DEV_WEB_PORT`   | `--web-dev-web-port`   | `5173`      |
| `web.webBundleDir` | `WEB_WEB_BUNDLE_DIR` | `--web-web-bundle-dir` | `www`       |
| `web.downloadDir`  | `WEB_DOWNLOAD_DIR`   | `--web-download-dir`   | `download`  |

## 安装包下载

`web.downloadDir` 会按顺序看**两个目录**，第一个有包的生效：

1. **应用数据目录**下的 `download/`（Windows 是 `%LOCALAPPDATA%\Anime Video\download`）：日常换包放这里，扔进去就生效，不用重装也不用重启；
2. **服务端目录**下的 `download/`（安装后是 `%LOCALAPPDATA%\Programs\动画管理服务\server\download`）：随安装包一起分发，`pnpm build` 会在这里放一份，装好即可下载。

两处目录里都认两种文件：

- `*.apk`：安装包本体。有 `app.apk` 就用它，否则取**修改时间最新**的那个（构建产物直接拷进来，不用改名）；同目录其它扩展名一律不分发；
- `version.json`：`{ "version": "1.2.0", "notes": "更新说明" }`，可省略。版本号只从**包所在的那个目录**读，不会把数据目录里的裸包配上随包目录的版本号。

访问 `https://<主机>:47823/download/` 会看到下载页，`/download/app.apk` 直接下载，`/download/version.json` 给客户端做版本判断（含大小与 SHA-256）。

> 数据目录里放过的包会一直压过随包目录。想让安装包更新时换新 APK，把数据目录里那个删掉（或改名成非 `.apk`）即可。

放在数据目录而不是随包的 `www`：APK 的更新频率远高于服务端安装包，每次换包都重新打包一次安装程序并不合理；数据目录里的文件可以直接替换，服务不用重启（每次请求重新读目录）。

开发态是 `server/download/`，安装版是 `%LOCALAPPDATA%\Anime Video\download\`。目录不存在或里面没有 `.apk` 时，下载页显示「尚未提供安装包」。下载时存下的文件名就是目录里那个包的名字（比如 `本地动画.apk`）。

## 发现与配对

| 配置项                   | 环境变量                   | 启动参数                     | 默认值  |
| ------------------------ | -------------------------- | ---------------------------- | ------- |
| `discovery.enabled`      | `DISCOVERY_ENABLED`        | `--discovery-enabled`        | `true`  |
| `discovery.port`         | `DISCOVERY_PORT`           | `--discovery-port`           | `47825` |
| `pairing.enabled`        | `PAIRING_ENABLED`          | `--pairing-enabled`          | `true`  |
| `pairing.codeTtlSeconds` | `PAIRING_CODE_TTL_SECONDS` | `--pairing-code-ttl-seconds` | `300`   |

发现不是独立服务：它只是 API 进程里的一个 UDP socket，跟着 API 一起启停，所以 API 停掉之后客户端就发现不到它——这正是想要的语义。端口被占用时同样启动失败，不会静默退化成「只能手动输入地址」。

`pairing.enabled` 决定是否允许局域网设备访问：打开时局域网设备必须先用配对码换取 token；**关闭后只有服务所在电脑（回环地址）能访问，局域网一律 403**——不是「关闭即免配对」。关闭后新设备无法配对，已配对设备也不再被放行。配对码用 `pnpm server cli pair code` 查看，`pair reset` 清除全部已配对设备。

## Logging

| 配置项                         | 环境变量                         | 启动参数                           | 默认值                      |
| ------------------------------ | -------------------------------- | ---------------------------------- | --------------------------- |
| `logging.directory`            | `LOGGING_DIRECTORY`              | `--logging-directory`              | `logs`                      |
| `logging.fileEnabled`          | `LOGGING_FILE_ENABLED`           | `--logging-file-enabled`           | `true`                      |
| `logging.components`           | `LOGGING_COMPONENTS`             | `--logging-components`             | `app,http,web,hls`          |
| `logging.sources`              | `LOGGING_SOURCES`                | `--logging-sources`                | `access,business,error,...` |
| `logging.httpEventSource`      | `LOGGING_HTTP_EVENT_SOURCE`      | `--logging-http-event-source`      | 事件映射                    |
| `logging.httpBusinessPrefixes` | `LOGGING_HTTP_BUSINESS_PREFIXES` | `--logging-http-business-prefixes` | `series.,season.,...`       |
| `logging.fileMaxBytes`         | `LOGGING_FILE_MAX_BYTES`         | `--logging-file-max-bytes`         | `52428800`                  |
| `logging.retentionDays`        | `LOGGING_RETENTION_DAYS`         | `--logging-retention-days`         | `30`                        |
| `logging.maxQueueBytes`        | `LOGGING_MAX_QUEUE_BYTES`        | `--logging-max-queue-bytes`        | `4194304`                   |
| `logging.bufferBytes`          | `LOGGING_BUFFER_BYTES`           | `--logging-buffer-bytes`           | `65536`                     |
| `logging.flushIntervalMs`      | `LOGGING_FLUSH_INTERVAL_MS`      | `--logging-flush-interval-ms`      | `250`                       |

## HLS

| 配置项                         | 环境变量                         | 启动参数                           | 默认值     |
| ------------------------------ | -------------------------------- | ---------------------------------- | ---------- |
| `hls.masterM3u8Name`           | `HLS_MASTER_M3U8_NAME`           | `--hls-master-m3u8-name`           | `master`   |
| `hls.mediaM3u8Name`            | `HLS_MEDIA_M3U8_NAME`            | `--hls-media-m3u8-name`            | `media`    |
| `hls.subtitleM3u8Name`         | `HLS_SUBTITLE_M3U8_NAME`         | `--hls-subtitle-m3u8-name`         | `subtitle` |
| `hls.imageM3u8Name`            | `HLS_IMAGE_M3U8_NAME`            | `--hls-image-m3u8-name`            | `image`    |
| `hls.globalSegmentConcurrency` | `HLS_GLOBAL_SEGMENT_CONCURRENCY` | `--hls-global-segment-concurrency` | `2`        |
| `hls.segmentMinDuration`       | `HLS_SEGMENT_MIN_DURATION`       | `--hls-segment-min-duration`       | `4`        |
| `hls.contextPoolSize`          | `HLS_CONTEXT_POOL_SIZE`          | `--hls-context-pool-size`          | `4`        |
| `hls.imageMaxConcurrency`      | `HLS_IMAGE_MAX_CONCURRENCY`      | `--hls-image-max-concurrency`      | `1`        |
| `hls.imageOutputWidth`         | `HLS_IMAGE_OUTPUT_WIDTH`         | `--hls-image-output-width`         | `320`      |
| `hls.imageOutputHeight`        | `HLS_IMAGE_OUTPUT_HEIGHT`        | `--hls-image-output-height`        | `180`      |
| `hls.imageMaxSegmentBytes`     | `HLS_IMAGE_MAX_SEGMENT_BYTES`    | `--hls-image-max-segment-bytes`    | `51200`    |
| `hls.imageMaxJpegBytes`        | `HLS_IMAGE_MAX_JPEG_BYTES`       | `--hls-image-max-jpeg-bytes`       | `47104`    |
| `hls.imageMaxCacheBytes`       | `HLS_IMAGE_MAX_CACHE_BYTES`      | `--hls-image-max-cache-bytes`      | `8388608`  |

## 其他环境变量

以下变量不是 `config.yaml` 的二级配置项，而是日志模块直接读取的运行环境变量：

| 环境变量    | 作用                                                              |
| ----------- | ----------------------------------------------------------------- |
| `NODE_ENV`  | 为 `production` 时关闭开发日志格式化输出                          |
| `LOG_LEVEL` | 设置 Pino 日志级别；未设置时生产环境为 `info`，其他环境为 `debug` |

日志文件按 component 和日期分目录，source 写入文件名；单文件超过上限时递增轮转序号：

```text
logs/http/2026-09-06/business.0001.ndjson
```

`component` 目前包括 `app`、`http`、`web` 和 `hls`。HTTP 请求访问、业务和错误日志分别使用
`access`、`business` 和 `error` source；HLS 的 native/manager source 保留在文件名中。文件内容为
原始 NDJSON，开发环境仍同时输出 `pino-pretty`，正式环境仍输出标准输出。

控制台和文件在同一个 worker 中写入，`fileEnabled: false` 仅关闭文件输出，仍需先编译 transport。
`maxQueueBytes` 限制主线程待写及在途日志的 UTF-8 字节数，默认 4MiB；超过上限丢弃新记录并向 stderr
报告数量，单条超大记录也受该限制。它不是进程总内存上限。

`retentionDays: 0` 禁用过期清理；其他非负整数在启动及每天午夜清理早于“当天减 N 天”的日期目录，
边界当天保留。`flushIntervalMs` 是低流量缓冲的定时提交间隔，不包含排队和磁盘耗时。
文件写入等待回调，但未调用 fsync，不承诺断电持久化。关闭超过 5 秒会终止日志 worker 并返回失败。

`logging.*` 配置项可通过现有配置注入规则使用 `LOGGING_*` 环境变量或命令行参数覆盖。

## 安装版的 CLI

装好之后没有 pnpm，也没有源码目录，服务端 CLI 要用随包的运行时执行：

```bat
set ANIME_VIDEO_DESKTOP=1
"D:/动画管理服务/runtime/node.exe" "D:/动画管理服务/server/cli.js" cert status
```

`ANIME_VIDEO_DESKTOP=1` 不能省。少了它 `getDataDirectory()` 会退回服务端目录（`{app}\server`），
证书、`settings.json`、配对 token 都写到运行时不会去读的位置，看起来就是「命令成功了但服务还是报缺证书」。
桌面端自己调用 CLI 时带的正是这个变量（见 `desktop/src/cli.rs`）。

新机器装完第一次启动会在服务起来之前自动补一套证书（`server/cli/ensure-certificates.ts`）：托盘点「启动服务」
就是一次显式触发，打包和仓库仍然不带任何证书；已经存在的证书一律不覆盖，过期或换网卡仍用 `cert renew`。

CA 的可信注册不会自动做——那一步会弹系统确认框——浏览器首次访问前自己执行一次 `cert install`。
