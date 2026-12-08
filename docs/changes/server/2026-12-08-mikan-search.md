# P9② 蜜柑搜索：RSS 解析与按季搜索接口

- 日期：2026-12-08
- 模块：server
- 类型：功能
- 涉及模块：server（`integrations/mikan`、`utils/episode-number`、`SourceController`）、shared（限流动作）

## 背景

「新增视频」要从蜜柑搜资源。列表数据只有一个来源：`GET <base>/RSS/Search?searchstr=<关键词>`。
RSS 里**没有磁力**，只有条目页链接（`/Home/Episode/<40 位 hash>`）；磁力留到用户点击时再解析，
所以打开抽屉只发一次请求。

这一批做搜索：RSS 解析、按季搜索接口、集号解析复用。磁力解析与前端抽屉在后面的批次。

## 目标与取舍

- **解析用 `fast-xml-parser`，不用正则**：`<torrent xmlns=…>`、CDATA、`&amp;` 三种都会让正则出错。
  `processEntities: false` 关掉实体展开（外部 XML，防 XXE 与实体炸弹），再用自写的
  `decodeXmlEntities()` 只解 XML 预定义的五个实体与数字引用，**不递归展开**自定义实体。
- **链接一律视为不透明 URL，但逐条复检 host 白名单**：镜像被投毒或页面里混进外站链接时整条丢弃——
  「按 hash 拼地址」只对白名单内的条目成立。
- **列表不预解析磁力**：一次搜索只有一个出网请求；点某一条才发一次条目页请求。
- **集号解析上移**：`parseEpisodeNumber()` 从 `bangumi/filenames.ts` 移到 `utils/episode-number.ts`，
  Bangumi 与蜜柑各自动导入。按项目约定 integration 之间互不引用，不能复制第二份正则。
- **200 但不是 RSS 要报 502**，不能返回空列表：运营商劫持页、登录页都会 200，
  空列表会被读成「这个关键词没有资源」。

## 涉及文件

| 文件                                                                     | 改动                                                                                                       |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `server/src/integrations/mikan/config.ts`                                | 新增：`resolveMikanConfig()` / `getMikanConfig()`，只读 `settings.download.mikan`，空值兜底                |
| `server/src/integrations/mikan/rss.ts`                                   | 新增：`parseMikanRss()`、`decodeXmlEntities()`、`MIKAN_RSS_MAX_BYTES`                                      |
| `server/src/integrations/mikan/search.ts`                                | 新增：`searchMikan()`、`ensureAllowedBaseUrl()`、`MikanSearchResult`                                       |
| `server/src/schema/source.ts`                                            | 新增：`sourceSearchSchema`（关键词可空、限长）、`sourceResolveSchema`（providerId + 40 位 hash，下一批用） |
| `server/controller/SourceController.ts`                                  | 新增：`POST /data/season/:seasonId/source/search`，季标题兜底关键词 + 限流 + 日志                          |
| `server/src/utils/episode-number.ts`                                     | 新增：`parseEpisodeNumber()`（从 bangumi 迁入）                                                            |
| `server/src/integrations/bangumi/{filenames,align,sync}.ts`              | `parseEpisodeNumber` 改从 utils 导入，`filenames.ts` 只保留特别篇标记与自然排序                            |
| `server/src/integrations/http.ts`                                        | 新增 `requestTextWithRetry()`（重试 2 次，复用 502/504 转换）                                              |
| `shared/security-limits.ts`                                              | 新增 `sourceSearch: 40` 动作与中文名                                                                       |
| `server/package.json`                                                    | 新增依赖 `fast-xml-parser`                                                                                 |
| `test/server/mikan-rss.test.ts`、`test/server/fixtures/mikan-search.xml` | 解析用例（真实结构 + 边界条目）                                                                            |
| `test/server/mikan-search.test.ts`                                       | 请求构造、映射、失败语义（mock 出网层）                                                                    |

## 实现要点

- **hash 是唯一键**：`<link>` 末段必须 40 位 hex，否则整条丢弃；同一 hash 只保留第一次出现
  （多个关键词会命中同一条）。
- **大小三级回落**：`<torrent><contentLength>` → `<enclosure length>` → 描述里的 `[657.06 MB]`。
  实测合集条目会给总大小（`[VCB-Studio]` 那条 118 GB），所以 UI 必须标「约」。
- **时间**：`<torrent><pubDate>` 形如 `2026-08-11T18:47:25.461386`（**不带时区**，微秒 6 位），
  按 `+08:00` 解释；顶层 `<pubDate>` 是 RFC 822，直接交给 `Date`。解析失败就不给字段，不猜。
- **字幕组**：只取标题首段 `[..]`（≤40 字），这是列表阶段的近似值；精确值（`PublishGroup` id）
  在条目页，下一批取到后写入本机记录。
- **关键词**：季标题兜底；两者都空时 400 并提示「先填标题或直接输入关键词」，
  不拿空串去问上游（会返回全站列表，等于给了一个「随便看看」的入口）。
- **限流按季分桶**：`consume('sourceSearch', seasonId)`，40 次 / 10 分钟。

## 行为变化

- 新接口 `POST /data/season/:seasonId/source/search`；响应 `{ provider, baseUrl, host, keyword, items, limited }`。
- 新依赖 `fast-xml-parser`（打进 `dist/server`，运行期不需要 node_modules）。
- `parseEpisodeNumber` 的导入路径变了（行为不变，21 例既有用例全部通过）。

## 验证

- `test/server/mikan-rss.test.ts`（9 例）：字段映射、三级大小回落、时区解释、集号、
  外站链接与非法 hash 剔除、重复 hash 去重、非法时间、实体解码、非 RSS 文本。
- `test/server/mikan-search.test.ts`（5 例）：URL 与参数（`proxy` / `maxBytes`）、镜像切换、
  200 非 RSS → 502、5xx → 502、429 → 429、白名单外地址 **不发请求** 直接 400。
- 真实网络冒烟：`searchMikan('进击的巨人')` → `host=mikanime.tv`、100 条，前三条分别命中
  `7³ACG`（3.86 GB）与 `VCB-Studio`（118 GB，合集总大小），集号与字幕组均正确解析。
- `tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- **未验证**：站点改版后的结构变化（只依赖 `<link>` 与 `<title>`，改动面已尽量小）。

## 未做（下一批）

- 条目页解析磁力（`POST /data/sources/resolve`）+ 10 分钟 LRU 缓存 + 字幕组记录。
- 前端「新增视频」抽屉的网络获取流程。
