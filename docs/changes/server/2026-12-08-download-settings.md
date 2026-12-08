# P9① 下载源设置：蜜柑域名与独立代理（含探测）

- 日期：2026-12-08
- 模块：server
- 类型：功能
- 涉及模块：shared（默认值/白名单）、server（设置存储与校验、探测）、web（设置页「下载源」分组）

## 背景

P9 要在「新增视频」里从蜜柑搜索资源，需要三件事：一个可切换的基址（国内 `mikanime.tv`、
海外 `mikanani.me`）、一条**只属于蜜柑**的代理、以及一组超时/并发。它们描述的是
「这个人用哪个站」，因此与 Bangumi / AI 一样放 `settings.json`，不进 `config.yaml`
（后者随安装包分发、升级会被覆盖）。

这一批只做**配置层**：可保存、可脱敏回显、可测试连通。搜索与磁力解析在后面的批次。

## 目标与取舍

- **默认值与白名单只有一份**：`shared/download-defaults.ts` 同时被设置存储归一化、
  参数校验、设置页默认值引用。改默认域名时不会漏掉某一边。
- **`baseUrl` 空串 = 恢复默认**，不是「清空成不可用」：地址为空时搜索必然失败，
  所以 `updateSettings()` 在写盘前就把它落成默认域名，文件里不会出现空值。
  （注意这与密钥的「空串 = 清空」相反，两段语义不同，别套用。）
- **`proxy` 空串 = 直连**，且与 `bangumi.proxy` / `ai.proxy` 互不继承：三个服务的出网
  路径彼此隔离，换一个不会影响另一个；也不设「没配代理就 503」的前置（`mikanime.tv` 实测直连可用）。
- **基址校验按 SSRF 处理**：只接受 `https`、host 精确命中 `mikanime.tv` / `mikanani.me`、
  不允许端口/路径/query。这个值会被拼进真实请求，放开任意域名等于给接口一个跳板。
- **探测返回 host 与状态码**：`ProbeResult` 扩了可选的 `status` / `host`，AI 与 Bangumi 的
  探测不受影响（不填）。日志只记 host 与耗时——代理地址里可能带凭据。

## 涉及文件

| 文件                                                  | 改动                                                                                                                                                                  |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shared/download-defaults.ts`                         | 新增：默认域名、host 白名单、默认超时/并发、`normalizeMikanBaseUrl()`、`isAllowedMikanBaseUrl()`                                                                      |
| `server/src/settings/store.ts`                        | `DownloadSettings` / `AppSettings` / `SettingsPatch` / `SettingsView` 加 `download`；`DEFAULT_SETTINGS`；`normalizeDownload()`；`updateSettings()` 里合并补丁并归一化 |
| `server/src/schema/settings.ts`                       | `download.mikan` 段（`.strict()`）：`baseUrl` 走白名单校验，其余复用超时/并发边界                                                                                     |
| `server/src/settings/probe.ts`                        | `probeDownload()`：拉一次 `RSS/Classic`，`200` 且内容含 `<rss` 才算通；失败文案区分「域名不可达」与「代理不工作」                                                     |
| `server/src/integrations/http.ts`                     | 新增 `requestText()`（复用二进制通道 + UTF-8 解码 + 去 BOM），供 RSS/条目页使用                                                                                       |
| `server/controller/SettingsController.ts`             | `POST /data/settings/download/probe`                                                                                                                                  |
| `web/src/api/settings.ts`                             | `MikanSettingsView`、`SettingsPatch.download`、`probeDownloadSettings()`、`ProbeResult.status/host`                                                                   |
| `web/src/utils/settings.ts`                           | `downloadFormFrom()` / `buildDownloadPatch()`（基址去结尾斜杠、空值提交默认域名）                                                                                     |
| `web/src/components/setting/DownloadSettingsCard.vue` | 新增：地址 + 「恢复默认」、独立代理、超时与并发折叠、保存/测试连接                                                                                                    |
| `web/src/views/setting/download.vue`                  | 新增路由页 `SettingDownload`                                                                                                                                          |
| `web/src/views/setting.vue`                           | 「外部服务」组加「下载源」；加入 `PC_ONLY_ROUTES`                                                                                                                     |

## 实现要点

- `normalizeDownload()` 与 `normalize()` 的其它段一致：只接受与默认值同类型的字段，
  基址空值/纯空白回落默认、去结尾斜杠，超时非正数回落默认，并发走 `normalizeConcurrency()` 夹取。
- `updateSettings()` 的顺序是「合并补丁 → 归一化 → 整体写回」，所以补丁里传 `baseUrl: ''`
  最终落盘的是默认域名；前端 `buildDownloadPatch()` 则直接把空输入变成默认值再比较，
  两条路殊途同归。
- 校验拒绝 `http://`、白名单外域名、`mikanime.tv.example.com` 这类前缀伪装、带端口与路径的地址；
  `mikanime.tv` 的结尾斜杠在 schema 里先 `replace(/\/+$/)` 再判断，避免「粘贴时多一个斜杠」被误拒。
- 探测的超时取 `min(settings.timeout, 20s)`：设置页是交互场景，等太久不如直接报失败；
  体积上限 256 KiB（`RSS/Classic` 实测约 83 KB）。

## 行为变化

- 设置页「外部服务」多一个「下载源」分组，只有可编辑的电脑上可见（手机与只读设备连入口一起收掉）。
- `GET /data/settings` 多返回 `download.mikan`；`PUT` 接受同名段。旧 `settings.json` 缺这一段时
  按默认值补齐，不需要迁移脚本。
- `ProbeResult` 多了可选字段，不改变既有两个探测的响应形状。

## 验证

- 新增 `test/server/download-settings.test.ts`（7 例）：白名单内/外、非 https、带端口路径、
  前缀伪装、归一化、空基址合法、未声明字段被拒。
- `test/server/settings.test.ts` 补 3 例：默认值与空值恢复默认（并断言**磁盘上**是默认域名）、
  脏值兜底（空基址/0 超时/超界并发）、保存下载段不影响其它分组。
- 实测 `https://mikanime.tv/RSS/Classic`：`200`、82,708 字节、约 1.2 s，开头即
  `<rss version="2.0">`，与探测判据一致。
- `tsc -p server/tsconfig.build.json --noEmit --skipLibCheck`、`pnpm --filter web type-check` 通过。
- **未验证**：设置页「下载源」分组的视觉与交互（未起浏览器截图），以及配置代理后的探测。

## 未做（后续批次）

- 蜜柑搜索（`POST /data/season/:seasonId/source/search`）与 RSS 解析。
- 条目页取磁力（`POST /data/sources/resolve`）与字幕组记录。
- 下载引擎（P10）。
