# 下载源（蜜柑）：搜索与磁力解析

设计来源：`.workbuddy/design/05-download-upload.md` 第二节 / 第七节，安全边界见
`.workbuddy/design/04-security-review.md` 第七节。本模块只**产出数据**：
搜到哪些资源、某条资源的磁力是什么。不下载 `.torrent`、不 `spawn` 下载器、不代替迅雷下载。

配置在设置页「下载源」（用户设置 `settings.json` 的 `download.mikan`），默认值与域名白名单
集中在 `shared/download-defaults.ts`。

## 能力边界

| 能力                  | 归属   | 说明                                                      |
| --------------------- | ------ | --------------------------------------------------------- |
| 搜索资源（RSS 列表）  | 服务端 | 一次搜索 1 个请求，**不含磁力**                           |
| 解析磁力（条目页）    | 服务端 | 用户点「复制磁力 / 迅雷下载」时才发，按 hash 缓存 10 分钟 |
| 复制磁力 / 唤起客户端 | 浏览器 | 服务端只给字符串，由系统协议处理器决定打开谁              |

## 接口

| 方法 | 路径                                   | 入参                            | 返回                                                     |
| ---- | -------------------------------------- | ------------------------------- | -------------------------------------------------------- |
| POST | `/data/season/:seasonId/source/search` | `{ keyword?: string }`          | `{ provider, baseUrl, host, keyword, items[], limited }` |
| POST | `/data/sources/resolve`                | `{ providerId: 'mikan', hash }` | `{ magnet, source: 'page' \| 'hash', publishGroup? }`    |

- 两条都在 `/data` 下，自动继承 `localOnly` 与 CSRF：手机配了管理码可用，只读设备 403。
- `keyword` 留空或只给空白时用**季标题**兜底；季标题也为空则 400，提示「先填标题或直接输入关键词」。
- `/source/search` 挂 `sourceSearch` 限流桶（40 次 / 10 分钟，按 `seasonId` 分桶）：抽屉首屏就发一次，
  上限比创建动作宽，但脚本连刷仍会停。
- `limited` 恒为 `true`：站点单次最多返回 100 条，没有分页参数，换结果只能换关键词，UI 要如实提示。

## RSS 解析（`server/src/integrations/mikan/rss.ts`）

用 `fast-xml-parser`，**不用正则拆 XML**：`<torrent xmlns=…>`、CDATA、`&amp;` 三种都会让正则出错。
解析器配置里 `processEntities: false`——这份 XML 来自外部，不开实体展开就没有 XXE 与实体炸弹的入口；
代价是 `&amp;` 会原样留着，由 `decodeXmlEntities()` 只解 XML 预定义的五个实体与数字引用，**不递归**。

字段映射：

| 输出            | 来源                                                                       | 规则                                                                                              |
| --------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `hash`          | `<link>` 末段                                                              | 必须是 40 位 hex；否则整条丢弃（磁力与去重都以它为键）                                            |
| `pageUrl`       | `<link>`                                                                   | host 必须命中白名单，外站链接整条丢弃（防镜像投毒）                                               |
| `title`         | `<title>`                                                                  | XML 实体解码后的原文                                                                              |
| `sizeBytes`     | `<torrent><contentLength>` → `<enclosure length>` → 描述里的 `[657.06 MB]` | 合集条目会给总大小，UI 必须标「约」                                                               |
| `publishedAt`   | `<torrent><pubDate>` → `<pubDate>`                                         | 前者不带时区（如 `2022-03-30T13:01:38.139`），按 **+08:00** 解释；后者是 RFC 822，直接交给 `Date` |
| `episodeNumber` | 标题                                                                       | `utils/episode-number.ts` 的 `parseEpisodeNumber()`，与 Bangumi 共用                              |
| `groupName`     | 标题首段 `[...]`                                                           | 只取前 40 字；这是列表阶段的近似值，精确值在条目页的 `PublishGroup` id                            |

同一 hash 只保留第一次出现（搜索结果里同一条会被多个关键词命中）。

## 失败语义

| 场景                                       | 返回                                                  |
| ------------------------------------------ | ----------------------------------------------------- |
| 域名/代理不可达、超时                      | 502 / 504，文案提示「切换域名或为下载源单独配置代理」 |
| 200 但内容不是 RSS（劫持页、登录页、改版） | **502**，不返回空列表——空列表会被读成「没有资源」     |
| 搜索路径 404                               | 502「站点可能已改版」                                 |
| 上游 429                                   | 429 原样透出                                          |
| 设置里被手改成白名单外地址                 | 400，且**不发请求**（拼地址前的最后一道 SSRF 兜底）   |
| 关键词无结果                               | 200 + 空列表，前端提示换关键词                        |

## 与其它模块的边界

- **配置**：只读 `src/settings/store.ts` 的 `download.mikan`，`proxy` 空串即直连，**不回落到**
  `bangumi.proxy` / `ai.proxy`。三个服务的出网路径彼此隔离。
- **集号解析**：`src/utils/episode-number.ts`，Bangumi 与蜜柑共同导入，不要复制第二份正则。
- **HTTP**：`requestTextWithRetry()`（`src/integrations/http.ts`），超时取设置值，重试 2 次，
  体积上限 2MB；网络层异常已转成 502/504，调用方不必自己判断。
- **不写库**：搜索与解析都不碰库文件、不扫描、不建目录。

## 未实现

- 条目页解析磁力（`/sources/resolve` 与 10 分钟 LRU 缓存、字幕组记录）——下一批。
- 可选下载引擎（qBittorrent / aria2）——P10。
- 其它源（nyaa / dmhy）：只有蜜柑，`providerId` 因此是字面量 `'mikan'`。
