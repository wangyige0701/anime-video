# 下载源（蜜柑）：搜索与磁力解析

设计来源：`.workbuddy/design/05-download-upload.md` 第二节 / 第七节，安全边界见
`.workbuddy/design/04-security-review.md` 第七节。本模块只**产出数据**：
搜到哪些资源、某条资源的磁力是什么。不下载 `.torrent`、不 `spawn` 下载器、不代替迅雷下载。

配置在设置页「下载源」（用户设置 `settings.json` 的 `download.mikan`），默认值与域名白名单
集中在 `shared/download-defaults.ts`。

## 能力边界

| 能力                  | 归属   | 说明                                                      |
| --------------------- | ------ | --------------------------------------------------------- |
| 搜索资源（RSS 列表）  | 服务端 | 一次搜索 **1~3 个请求**，**不含磁力**                     |
| 解析磁力（条目页）    | 服务端 | 用户点「复制磁力 / 迅雷下载」时才发，按 hash 缓存 10 分钟 |
| 复制磁力 / 唤起客户端 | 浏览器 | 服务端只给字符串，由系统协议处理器决定打开谁              |

## 接口

| 方法 | 路径                                   | 入参                            | 返回                                                                           |
| ---- | -------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------ |
| POST | `/data/season/:seasonId/source/search` | `{ keyword?: string }`          | `{ provider, baseUrl, host, keyword, items[], limited, bangumiId?, scopes[] }` |
| POST | `/data/sources/resolve`                | `{ providerId: 'mikan', hash }` | `{ magnet, source: 'page' \| 'hash', publishGroup?, bangumiId? }`              |

- 两条都在 `/data` 下，自动继承 `localOnly` 与 CSRF：手机配了管理码可用，只读设备 403。
- `keyword` 留空或只给空白时用**季标题**兜底；季标题也为空则 400，提示「先填标题或直接输入关键词」。
- `/source/search` 挂 `sourceSearch` 限流桶（40 次 / 10 分钟，按 `seasonId` 分桶）：抽屉首屏就发一次，
  上限比创建动作宽，但脚本连刷仍会停。一次搜索最多打 3 个上游请求（见下），仍在桶内。
- `limited` 恒为 `true`：站点**每个** RSS 请求最多返回 100 条，没有分页参数，换结果只能换关键词。
- `scopes` 说明这批结果是怎么来的，UI 据此如实描述覆盖范围（**不要谎称「全部字幕组」**）：
  `['keyword']` = 只有关键词命中；`['keyword','bangumi']` = 已按番剧补全。
- `bangumiId` 只有补全成功时才出现，是 `/RSS/Bangumi?bangumiId=` 的入参，也是排查的依据。

## 为什么关键词搜索只有一两个字幕组

蜜柑的 `/RSS/Search` 是**标题包含关键词**的模糊匹配，且只给最近 100 条。用整条季标题
（如「乱世千金倪亚·利斯顿转生为娇弱千金的弑神武人华丽无双录」）去搜，只有命名习惯与它
逐字一致的组能命中——实测同一部动画只剩 1~2 个组、29 条；换成番剧维度就有了 5 个组、79 条：

| 请求                                 | 命中                       |
| ------------------------------------ | -------------------------- |
| `/RSS/Search?searchstr=<完整季标题>` | 29 条 / 2 组（同一组派生） |
| `/RSS/Search?searchstr=乱世千金`     | 79 条 / 5 组               |
| `/RSS/Bangumi?bangumiId=4058`        | 79 条 / 5 组               |

所以一次搜索的最优路径是三步（**逐步降级**，任一失败都只影响「多几个组」）：

1. `/RSS/Search?searchstr=<关键词>` —— 关键词命中，顺带确定「搜的是哪部」；
2. 首条的条目页（`resolve.ts`，命中缓存后不额外出网）—— 从中取 `bangumiId`；
3. `/RSS/Bangumi?bangumiId=<id>` —— 该番剧全部条目，与第 1 步按 hash 合并去重。

关键词命中的条目排在前面（更贴近用户输入），合并后仍受「每个请求各 100 条」约束。

## RSS 解析（`server/src/integrations/mikan/rss.ts`）

用 `fast-xml-parser`，**不用正则拆 XML**：`<torrent xmlns=…>`、CDATA、`&amp;` 三种都会让正则出错。
解析器配置里 `processEntities: false`——这份 XML 来自外部，不开实体展开就没有 XXE 与实体炸弹的入口；
代价是 `&amp;` 会原样留着，由 `decodeXmlEntities()` 只解 XML 预定义的五个实体与数字引用，**不递归**。

**结构按真实响应映射，不用 `unknown` 鸭子类型**：XML 解析结果先过 zod 的 `feedSchema`
（`rss > channel > item*`，`item` 单条时是对象、多条时是数组），之后每个字段都是已声明的形状；
形状不对（不是 RSS、镜像改版）直接返回空列表，不用 `as` 硬转。
夹具 `test/server/fixtures/mikan-search-real.xml` 是 2026-12 从 `mikanime.tv/RSS/Search` 原样裁剪的片段
（原始完整响应不入库，放在 `.cache/mikan/raw/`），真实页面里才有的东西都以它为准。

字段映射：

| 输出            | 来源                                                                       | 规则                                                                                              |
| --------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `hash`          | `<link>` 末段                                                              | 必须是 40 位 hex；否则整条丢弃（磁力与去重都以它为键）                                            |
| `pageUrl`       | `<link>`                                                                   | host 必须命中白名单，外站链接整条丢弃（防镜像投毒）                                               |
| `title`         | `<title>`                                                                  | 实体解码 + 去控制字符/双向覆写 + 折叠空白，截 300 字                                              |
| `sizeBytes`     | `<torrent><contentLength>` → `<enclosure length>` → 描述里的 `[657.06 MB]` | 合集条目会给总大小，UI 必须标「约」                                                               |
| `publishedAt`   | `<torrent><pubDate>` → `<pubDate>`                                         | 前者不带时区（如 `2022-03-30T13:01:38.139`），按 **+08:00** 解释；后者是 RFC 822，直接交给 `Date` |
| `episodeNumber` | 标题                                                                       | `utils/episode-number.ts` 的 `parseEpisodeNumber()`，与 Bangumi 共用                              |
| `groupName`     | 标题首段 `[...]`                                                           | 只取前 40 字、过 `plainText()`；这是列表阶段的近似值，精确值在条目页                              |

同一 hash 只保留第一次出现（搜索结果里同一条会被多个关键词命中；番剧补全后同样按 hash 去重）。

## 条目页解析与缓存（`server/src/integrations/mikan/resolve.ts`）

磁力**不在列表阶段拼**：RSS 里没有磁力，条目页才有含 tracker 的完整磁力。用户点「复制磁力 /
迅雷下载」时才 `GET <base>/Home/Episode/<hash>`，页面只取三处：

| 输出           | 来源                                                            | 规则                                                                                                    |
| -------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `magnet`       | `href="magnet:?xt=urn:btih:…"`                                  | 先解码实体再校验；**btih 必须等于请求的 hash**（页面里有推荐位与广告位，取错比取不到更糟）；长度 ≤ 4096 |
| `publishGroup` | `/Home/PublishGroup/<id>` 链接，或新版页面的「字幕组：…」纯文本 | 有链接时给 `{ id, name }`；新版页面只有名字（`id` 缺省），见下                                          |
| `bangumiId`    | `/Home/Bangumi/<id>` 或 `/RSS/Bangumi?bangumiId=<id>`           | 用于搜索时补全同一番剧的其它字幕组                                                                      |

**两种字幕组标记都要认**（2026 起的页面换了结构，老正则只能取到 `undefined`，导致「上次来源」永远记不住）：

- 老版：`<a href="/Home/PublishGroup/338">NC-Raws</a>` —— 同时有 id 与名字；
- 新版：`<p class="bangumi-info">字幕组：&#x751F;&#x8089;/&#x4E0D;&#x660E;&#x5B57;&#x5E55;</p>`
  —— 纯文本，且中文写成**数字实体**，必须解码后再净化（`plainText()`）。

- **实体必须解码**：页面里是 `&amp;tr=…`，不解码时第一个 tracker 之后的所有参数会被拼坏
  （表现为「能打开但没有 tracker」）。
- **缓存**：键 `baseUrl|hash`，10 分钟、200 条 LRU，命中后移到队尾。切镜像后不会命中旧域名结果。
- **回退**：页面非 200、超时、解析不到磁力时返回 `source: 'hash'` 的
  `magnet:?xt=urn:btih:<hash>`（无 tracker，依赖 DHT），前端提示「未取到 tracker，可能影响速度」。
  回退结果**不缓存**——网络恢复后应能重新拿到 tracker。
- 页面 HTML 不回传前端，也不落盘。

## 注入与 SSRF 防范

| 面             | 现状                                                                                                | 结论                                                          |
| -------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| SSRF           | 客户端只能给 `providerId + hash`，地址一律服务端按白名单拼；`settings.json` 被手改也在拼地址前校验  | 不需要额外库；关键是**接口永远不接受 URL**                    |
| XXE / 实体炸弹 | `processEntities: false`，只解 XML 预定义实体与数字引用，不递归                                     | `fast-xml-parser` 已覆盖，不引入 DOM 解析器                   |
| XML 结构欺骗   | zod schema 校验 + 逐条合法性（hash/host/长度）                                                      | 结构不对返回空列表，不做 `as` 断言                            |
| HTML 注入      | 服务端**从不把 HTML 回传或渲染**；只用正则取磁力与两段文本                                          | 不需要 `sanitize-html`（没有 HTML 进入渲染层）                |
| XSS            | 前端全部走模板插值，`v-html` 在整个 `web/src` 里为 0 处                                             | 不引入 `DOMPurify`：没有注入点可用；Vue 插值本身就是转义      |
| 磁力协议注入   | 服务端 `isValidMagnet()` 只认 `magnet:?xt=urn:btih:<40 hex>` 前缀；前端赋值 `href` 前不再拼别的协议 | 若以后要在前端直传 URL，才需要再加一层 `new URL()` 协议白名单 |
| 文本欺骗       | 标题/组名过 `plainText()`：去 C0/C1 控制字符与 `U+202A~202E`、`U+2066~2069` 双向覆写，截长度        | 纯文本净化足够；不需要富文本清洗库                            |

**「有没有成熟库可以直接用」的结论**：这条链路上能用的成熟库是 `fast-xml-parser`（已在用）与
`zod`（已在用）。HTML 侧没有需要清洗的东西——不解析 DOM、不渲染上游 HTML、不回传 HTML，
引入 `sanitize-html` / `DOMPurify` 只会多一个依赖而减少不了任何实际风险；等真要展示上游
HTML（比如条目的富文本简介）时再引，那时用 `sanitize-html`（服务端）/ `DOMPurify`（浏览器）
并且**必须**配 allowlist，不要用正则脱敏。

## 失败语义

| 场景                                       | 返回                                                  |
| ------------------------------------------ | ----------------------------------------------------- |
| 域名/代理不可达、超时                      | 502 / 504，文案提示「切换域名或为下载源单独配置代理」 |
| 200 但内容不是 RSS（劫持页、登录页、改版） | **502**，不返回空列表——空列表会被读成「没有资源」     |
| 搜索路径 404                               | 502「站点可能已改版」                                 |
| 上游 429                                   | 429 原样透出                                          |
| 设置里被手改成白名单外地址                 | 400，且**不发请求**（拼地址前的最后一道 SSRF 兜底）   |
| 关键词无结果                               | 200 + 空列表，前端提示换关键词                        |
| 番剧补全失败（条目页/番剧 RSS 任意一步）   | 200 + **关键词结果**，`scopes: ['keyword']`，不报错   |

## 与其它模块的边界

- **配置**：只读 `src/settings/store.ts` 的 `download.mikan`，`proxy` 空串即直连，**不回落到**
  `bangumi.proxy` / `ai.proxy`。三个服务的出网路径彼此隔离。`ensureAllowedBaseUrl()` 放在
  `mikan/config.ts`（不在 `search.ts`）：`search.ts` 现在要调 `resolve.ts` 补全番剧，基址校验留在
  `search.ts` 会形成循环依赖。
- **集号解析**：`src/utils/episode-number.ts`，Bangumi 与蜜柑共同导入，不要复制第二份正则。
- **HTTP**：`requestTextWithRetry()`（`src/integrations/http.ts`），超时取设置值，重试 2 次，
  体积上限 2MB；网络层异常已转成 502/504，调用方不必自己判断。**UA 由 `http.ts` 统一注入**
  （`~shared/user-agent` 的 `APP_USER_AGENT`），蜜柑模块不传 `User-Agent`——蜜柑对空 UA 会
  返回拦截页，写明标识也便于对方在限流时区分调用方。
- **不写库**：搜索与解析都不碰库文件、不扫描、不建目录。

## 未实现

- 可选下载引擎（qBittorrent / aria2）——P10。
- 其它源（nyaa / dmhy）：只有蜜柑，`providerId` 因此是字面量 `'mikan'`。
- 按字幕组过滤搜索：站点 RSS 没有 `group` 参数，只能靠「番剧补全 + 前端分组」，
  见前端 [source-search.md](../web/source-search.md)。
