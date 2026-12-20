# Bangumi 数据同步

## 职责边界

本模块负责把 Bangumi 的元数据与本地视频目录整合：

- 从 Bangumi 搜索条目、读详情与剧集列表；
- 用规则（必要时用模型）把「本地季目录 → 条目」「本地文件 → 官方剧集」对应起来；
- 把系列标题与图集、季资料、季标题、集标题、集数数字与集顺序写入库文件。

不负责：数据层的扫描与持久化（见 `server/AGENTS.md` 的「系列、季、集数据层」）、前端的展示与确认（见 `web/AGENTS.md` 的「详情页 Bangumi 同步」）。

代码在 `server/src/integrations/`：

| 文件                   | 职责                                                                      |
| ---------------------- | ------------------------------------------------------------------------- |
| `http.ts`              | 最小 JSON 客户端：CONNECT 隧道、keep-alive 连接池、超时、429/5xx 退避重试 |
| `bangumi/config.ts`    | 从用户设置解析 Bangumi 请求参数（地址、UA、代理、超时）                   |
| `bangumi/client.ts`    | 搜索、条目详情、剧集分页                                                  |
| `bangumi/filenames.ts` | 文件名集号解析、特别篇标记、自然排序                                      |
| `bangumi/images.ts`    | 封面下载与校验（域名白名单、体积/像素上限、类型嗅探、去重与入库）         |
| `bangumi/align.ts`     | 官方剧集归一化与「文件 ↔ 官方集」的规则对齐                               |
| `bangumi/prompts.ts`   | 季映射与集对齐的提示词契约与结果校验                                      |
| `bangumi/tags.ts`      | 标签到系列类型的映射（规则命中 → 剩余交模型）                             |
| `bangumi/sync.ts`      | 三段流程的编排、预览构建、写入                                            |
| `ai/config.ts`         | 从用户设置解析 AI 请求参数（地址、密钥、模型、代理、超时）                |
| `ai/client.ts`         | OpenAI 兼容的 JSON 客户端（兼容性降级）                                   |

Bangumi 与 AI 是两个独立模块，互不引用；只共用 `http.ts`，配置各自从 `src/settings/store.ts` 读取。

## 配置来源

两个模块都只读**用户设置**（`settings.json`，位于应用数据目录——与目录白名单同规则：桌面端是系统用户目录，开发态是服务目录，由设置页维护），`config.yaml` 与 `.env` 不再参与：

- 解析是纯函数：`resolveBangumiConfig(settings.bangumi)` / `resolveAiConfig(settings.ai)`，字符串 trim、地址去尾部斜杠、非法超时回退默认值、并发数按 `normalizeConcurrency()` 夹到 `shared/settings-limits.ts` 规定的 1–16；`getBangumiConfig()` / `getAiConfig()` 只是「读设置再解析」的薄封装。
- **并发**：`bangumi.concurrency` / `ai.concurrency` 是同时发往上游的请求数上限，默认 3 / 2。使用点是 `loadSubjects()`（条目之间）、`searchCandidates()`（关键词之间）与 `runPreview()` 的逐季对齐，都走 `src/utils/concurrency.ts` 的 `mapWithConcurrency()`。单个条目内部仍串行（详情 → 剧集分页，后者依赖 offset），不要在那里再开一层并发。剧集分页按 `EPISODES_PAGE_SIZE = 100` 取——这是 Bangumi v0 的上限，传 200 也只会返回 100，多出来的是空翻页。`mapWithConcurrency()` 失败即停止领取新任务：并发拉取多个条目时，其中一个 404 后其余不会继续跑，避免错误已经返回还在消耗 Bangumi 配额。
- 这里**不自建缓存**：`readSettings()` 已持有进程内快照并在写入后更新，多一层缓存只会制造「设置页改完不生效」的问题。
- 未配置时客户端直接抛 503 并提示去设置页填写，不发出必然失败的请求（AI 缺地址/密钥/模型任一项，Bangumi 缺地址）。
- 旧 `.env` 里的 `AI_*` / `BANGUMI_*` / `BGM_*` 可用 `pnpm --filter server exec tsx ../scripts/migrate-env.ts` 一次性写入 `settings.json`，脚本只补空字段，不覆盖设置页里已有的值。
- 两个代理互相独立，不做继承：Bangumi 的代理只作用于 Bangumi 请求，AI 的代理只作用于 AI 请求。

## Bangumi 数据模型

剧集只有三个字段有用，含义容易混淆：

| 字段   | 含义                                                              | 是否落库                       |
| ------ | ----------------------------------------------------------------- | ------------------------------ |
| `type` | 0 本篇（含第 0 话）、1 特别篇、2 OP、3 ED、4 PV/CM、5 MAD、6 其他 | 只用于分类                     |
| `sort` | 播出顺序号，可跨条目连续，可为 0 或小数                           | 勾选对应集后写入 `episodeNumber` |
| `ep`   | 条目内 1-based 序号，跨条目重复，SP 恒为 0                        | **完全不用**                   |

因此：

- 排序键必须是 `(partIndex, kind 分组, sort)`：`type` 只保留 0/1，`type=4` 的 PV 也可能是 `sort=0`，混进来会与「第 0 话」抢同一个位置。**正片条目、特别篇与额外条目分桶**：正片条目里 `type=0` 的本篇为 `main`、`type=1` 的特别篇为 `special`；平台为 OVA / OAD / 剧场版 / 电影 / 特别 / 番外 / 其他等（`isMainSubjectPlatform()`）的独立条目是另一套编号体系，统一排在所有正片条目之后，并各自带 `kind`（`ova` / `oad` / 平台文案；条目内 `type=1` 也归条目平台，不落回特别篇）。官方桶顺序是「正片本篇（按 partIndex、sort）→ 正片条目的特别篇（按 partIndex、sort）→ 独立条目（按 partIndex、sort）」：特别篇常从 0/1 重新编号，与正片混排会按 `sort` 插进正片中间。`OfficialEpisode.order` 给出这一官方统一顺序，用于预览里无集数文件的依次排列与同集数时的保序；`apply` 写入的是预览顺序。
- 只给 **`kind === 'main'`** 的集写集数数字：`officialSort` 来自 `sort`，其余类型（`special` / `ova` / `oad` 等）`officialSort: null`、`episodeNumberEnd: null`，提交 `episodeNumber: null` 清掉旧值——把非正片的 `sort` 落库会与正片集号撞车（`ep` 字段始终不用）。**唯一例外是补充说明经模型 `numbers` 显式指定**：例如「序章集数标为第0集」可让匹配到特别篇的文件写 `0`（`officialSort` 取指定值，`episodeNumberEnd` 为 `null`），仅 AI 生效且文件已对应官方集时应用；配置与解析见下文提示词契约。
- 项目内的 `sort` 是 1..N 的连续位置号，不承载「第几集」语义；独立的 `episodeNumber` 保存官方小数集号，`episodeNumberEnd` 是合并集的结束集号。旧集没有该字段时以当前 `sort` 参与插入定位；新数字插入后重编 `sort`，**不给未设置集号的集补数字**——集号只能来自官方或用户手动设置。落库走 `Season.updateEpisodeNumbers(updates, ends)`（集号 + 区间一次写完），显式勾选整体重排时再走 `Season.rewriteEpisodeOrder(ids)`。
- 预览的季内顺序：**先按有效集数（`officialSort`）分组，有集数的在前并按集数升序，没有集数的依次排在后面**。有效集数就是本季会写出的集号——正片官方 `sort`，或补充说明经 `numbers` 指定的数字（如把序章指定为第 0 集，它就会排到正片第 1 话之前）；无集数的（特别篇、OVA / 剧场版等独立条目）按 `OfficialEpisode.order` 依次排（正片特别篇在前、独立条目在后）；对不上的（NCOP、合集、花絮等额外视频）没有 `order`，排在最后并保持文件名顺序。同集数按官方 `order` 保序。未匹配文件即使之前被写过集号，也不能插回正片中间。
- 对不上的集提交的是 `episodeNumber: null`（清空），不是「不改」：以前同步把未编号的集固化成位置号，额外视频会顶着「第 6 集」，只有显式清空才能纠正。

## 三段接口

| 方法 | 路径                                     | 作用                                             | 写库 |
| ---- | ---------------------------------------- | ------------------------------------------------ | ---- |
| POST | `/data/series/:seriesId/bangumi/match`   | 搜索 + 模型季映射，返回候选与建议                | 否   |
| POST | `/data/series/:seriesId/bangumi/preview` | 按确认的映射拉详情与剧集，生成 changeSet         | 否   |
| POST | `/data/series/:seriesId/bangumi/apply`   | 校验后写入季资料与归属、集标题与顺序、主节点图集 | 是   |
| POST | `/data/season/:seasonId/bangumi/match`   | 只搜这一季，返回候选与该季的建议                 | 否   |
| POST | `/data/season/:seasonId/bangumi/preview` | 只生成这一季的资料与集标题 diff                  | 否   |
| POST | `/data/season/:seasonId/bangumi/apply`   | 只写这一季的资料、归属、集标题与顺序             | 是   |

季级三段接口供季详情页使用，**范围收窄而不是另写一套**：

| 环节    | 季级做法                                                                                                                       |
| ------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 输入    | `readSeasonInput()` 只读一个季，`path` 不带系列前缀（范围只有这一季，不存在同名季歧义）                                        |
| match   | 复用 `runMatch()`；关键词与系列级同一口径 = **主系列标题** + 用户自定义关键词，不接收成员关键词（那是合并组的概念），也不额外塞季标题 / 季目录名 |
| preview | 复用 `runPreview()`，再由 `pickSeasonPreview()` 取出这一季；只返回 `season`（系列级也只返回 `seasons`）                        |
| apply   | 复用 `applyChangeSet([series], { seasons: [...] })`；请求体是平铺的一个季，路径与体里的 `seasonId` 不一致直接拒绝              |
| 进度    | 检索进度按 `seasonId` 记，与系列级按 `seriesId` 记互不影响（同一张进程内状态表，键不同）                                       |

`BangumiController` 只做「取实体 → 调编排 → 记日志」，参数模式在 `src/schema/bangumi-sync.ts`（`preview` 每季最多三个条目、`apply` 的季资料字段范围与排序数组形状），归属校验在编排层（需要读数据层）。

`match` 与 `preview` 还接受一个可选的 `hint`（用户补充说明），见下节。

## 原始请求记录（请求数据面板核对用）

`match` 与 `preview` 仍不额外发请求，但会把本次实际发出的 Bangumi 请求原始响应一并返回，界面据此展示「所有请求的所有数据」：

- `MatchResult.searchRequests: BangumiSearchRequest[]`：每个关键词每一页一条，按关键词顺序与页序排列，字段 `{ keyword, page(1-based), offset, ok, total, error?, data, cached? }`。`data` 是该页上游返回的全部行——未去重、未过滤、未按提示词预算截断；失败的页也保留一条并带 `error`；`cached: true` 表示这一页沿用前端回传的缓存、本次没有请求上游。由 `collectSubjectPages()` 在请求成功/失败后回调记录、`searchCandidates()` 透传、`runMatch()` 汇总排序；`candidates` 仍是去重后的完整候选（进提示词前另走 `limitPromptCandidates()` 裁剪）。
- `PreviewResult.subjectRequests: BangumiSubjectRequest[]`：每个被请求条目一条，按 `allSubjectIds` 顺序，字段 `{ subjectId, ok, error?, detail, episodes, cached? }`。`detail` / `episodes` 是接口原始响应，`episodes` 不过滤 `type`；`loadSubjects()` 对成功与失败都记录（失败时保留已取回的 `detail`），`runPreview()` 透传；`cached: true` 表示该条目沿用前端回传的缓存。季级 `pickSeasonPreview()` 也带出同一字段。
- 这些字段只读展示，不参与对齐、差异对比与写入，`apply` 不消费。
- **前端缓存回传只用于本次请求**：`match` 可选 `searchCache: BangumiSearchCachePage[]`、`preview` 可选 `subjectCache: BangumiSubjectCacheEntry[]`（系列级与季级 schema 都接收，字段见 `src/schema/bangumi-sync.ts`）。服务端用 `normalizeSearchCache()` / `normalizeSubjectCache()` 逐项校验：搜索页需关键词非空、`offset` / `total` 为合法非负数、行至少有 `id` 与 `name`；条目需 `detail.id === subjectId`、`detail.type === 2`（动画）、剧集 `id / type / sort` 齐全。非法项直接丢弃并按正常流程请求上游，不拦截整次匹配 / 预览。搜索页命中复用缓存页、条命中复用详情与剧集，分别不调用 `searchSubjects()` / `getSubject()` / `getSubjectEpisodes()`；缺失的页或新增条目照常真实请求。服务端不保存跨请求缓存。

`match` 另接受一个可选的 `searchPages`（每个关键词查几页，见「搜索范围」一节）与 `customKeywords`（用户自输关键词）；`preview` 与 `apply` 不需要它们。

**同步范围是合并组，不是单个系列。** 详情页把主系列与被合并系列的季拼在一起展示，同步必须覆盖同一范围，否则成员的季永远拿不到标题与排序：

- `BangumiController.mergeGroup()` 按主系列的 `mergedIds` 取成员（悬空 id 跳过）；
- `readLocalSeasons()` 遍历整组，成员季的 `path` 加「系列名 / 季目录名」前缀——两组都可能有叫「正片」的季目录；
- `runMatch()` 额外接收成员标题参与搜索关键词（续作常是另一个名字）；
- `applyChangeSet()` 接收整组，按 `seasonId` 跨系列查找季，系列标题（若用户填了）写主系列，季资料仍写各季自己的文件，保存时等整组落盘。

## 搜索范围（按次配置）

搜索接口分页返回，用户能调的是「每个关键词查几页」，不是单页条数：

- **单页固定 10 条，`limit` 由本项目显式传给上游**（`shared/bangumi-search.ts` 的 `BANGUMI_SEARCH_PAGE_SIZE`）。页大小必须自己管控：`offset` 是「页号 × 页大小」算出来的，若把条数交给上游默认值，翻页步长就跟着上游漂移。10 同时是加这个功能之前的实际候选规模（旧代码只有 `.slice(0, 20)` 这个客户端上限，请求从未带过 `limit`，上游默认回 10），所以「一页 = 历史行为」。实测上游搜索接口单次最多只给 20 条（传 50 也回 20），把一页写成 20 等于默认配置下候选与提示词体积直接翻倍。
- **页数 1–5，默认 1**，由 `match` 请求体的 `searchPages` 传入（`bangumi-sync.ts` 的 zod 校验范围，编排层再用 `normalizeBangumiSearchPages()` 兜底）。它是**这一次同步的参数**，不进 `settings.json`：不同名字的同名作品数量差别很大，逐次选择比一个全局值合理。
- **关键词默认只有主系列标题**（`resolveSearchKeywords()`：标题为空才退回目录名）。目录名不默认参与：它与标题多数时候只差标点、全角半角或缩写，搜出来是同一批候选，却让请求数（关键词数 × 页数）翻倍；真需要按目录名搜时用自定义关键词补。合并成员与本地季标题多数时候与主系列同名或只差后缀，搜回来候选重合，而请求数 = 关键词数 × 页数、候选按条数计 token；但它们也可能是另一部作品（续作换名、OVA 独立条目），所以由 `match` 的 `memberKeywords: string[]` **逐个勾选**加入，服务端与真实候选标题（成员标题 + 季标题）求交集，未知字符串忽略。
- **自定义关键词**：`match` 还接受 `customKeywords: string[]`（最多 8 条、单条 40 字），**不参与白名单**——它就是为了「正片与剧场版标题不一致」准备的，用户手输什么就搜什么；每个关键词各检索一轮再合并、去重。`normalizeCustomKeywords()` 负责 trim / 超长丢弃 / 按条数截断，schema 只做请求形状校验。
- **分页参数必须放 query**：`POST /v0/search/subjects?limit=10&offset=20`。放 body 会被上游忽略并永远返回第一页（已用真实接口核对）；`client.ts` 的 `buildSearchPath(offset)` 是纯函数，`searchSubjects(keyword, offset)` 返回 `{ data, total }`。
- **单关键词串行翻页**：`collectSubjectPages()` 的 `offset` 一律按 `页号 × BANGUMI_SEARCH_PAGE_SIZE` 推进，**不看上一页实际返回了多少条**——条数与步长绑在一起才不会跳着取。末页判定优先用上游的 `total`（取满即停）；只有上游不报总数（`total = 0`）时才把「不足一页」当末页，否则上游某一页给得偏少就会静默少取候选。关键词之间仍按 `bangumi.concurrency` 并发。
- 上次匹配没命中时，把页数调大再点「重新匹配」即可扩大候选池，不需要改全局设置。

## 检索失败的处理（部分失败降级为告警）

`searchSubjects()` 对上游失败**一律抛 `ApiError`**（非 200、body 无法解析、网络层超时/代理不可用），不再静默返回空页——否则「这个关键词被限流了」和「这个名字没有结果」在界面上长得一模一样，候选少了一批也没人知道。

`searchCandidates()` 按关键词隔离失败：单个关键词挂掉时记下原因、该关键词按「已查完 / 0 条」上报进度，其余关键词照常取候选。汇总规则在 `runMatch()`：

- **有候选、部分关键词失败** → `warnings` 里加一条「「X」检索失败（原因），候选可能不全」，匹配照常返回，模型照常挑选；
- **全部关键词失败** → 直接抛 502，消息带上每个关键词的失败原因（不能只说「搜索无结果」，那会让用户去调页数，方向完全错了）；
- **全部成功但命中 0 条** → 仍然是原来的「Bangumi 搜索无结果」。

## 检索进度（事件推送）

`match` 是同步请求：搜索与模型挑选都在同一个响应里完成。页数调大后每个关键词要串行翻 2–5 次，上游单次 2–11s，期间前端只有一整块 loading。为了能显示「查到第几页」，进度通过统一事件连接 `/data/events` 推送（见 [event-stream](event-stream.md)）：

- `progress.ts` 维护 `seriesId → 快照`，记录每个关键词的 `donePages / rows / done`、总 `rows` 与阶段（`search` / `model`）；
- 编排层发事件：`runMatch()` 发 `begin`（页数与关键词）、`collectSubjectPages()` 每查完一页发 `page`、搜索结束发 `model`；`recordSearchProgress()` 写表并把**完整快照**广播成 `bangumi.match.progress`；
- `clearSearchProgress()` 在 `match` 结束（成功或失败）时推一条 `progress: null`，前端据此收起进度；
- 载荷带 `seriesId`：多个对话框同时打开也不会串。

刻意**不做轮询**：同步请求十几秒，700ms 轮一次既浪费请求也让服务端多一个接口；统一连接已经把「服务端主动通知」这条路铺好了。

## 季映射的匹配口径

`runMatch()` 把候选项交给 `buildMatchMessages()` 的 `MATCH_SYSTEM`，匹配优先级写进固定提示词：

- 条目名（原名 / 中文名）与系列标题、季目录名的语义对应优先（忽略标点、间隔号、空格、全半角差异）；其次看目录名里的季序含义与首播日先后；
- **本地文件数 `fileCount` 只是辅助**：本地可能缺集、未播完或只收部分集，`fileCount` 明显小于候选的官方本篇话数 `eps` 属正常，不能仅因话数差大就判不匹配；`eps=0` 表示未定 / 未知，不拿来比较；
- 同名候选优先选正传本篇，排除标题含迷你 / 短片 / Q版 / 总集篇 / 剧场版等派生条目；同一作品分割放送的多个部分按播出顺序全部列入；
- 只有标题明显无关或等价候选确实无法区分时才留空 `subjectIds`，存在明确标题对应必须给出 id。校验仍由 `parseMatchResult()` 做（只能回传候选内的 id）。

## 用户补充说明（人工纠正）

模型只有一次输入、没有上下文，结果不符合预期时唯一的修正手段是「把说明带过去重算」。为此 `match` 与 `preview` 各接受一个可选 `hint` 字段（≤ `HINT_MAX_LENGTH`，见 `shared/bangumi-hint.ts`）。

- **不带说明时不追加任何规则**（system 即固定提示词本身）。附加规则只在 `hint` 非空时拼到 system 末尾（`buildMatchMessages()` / `buildAlignMessages()`），payload 与不带说明时完全一致。把「这里可能有人类干预」写进固定提示词，等于让首轮匹配也被这段规则影响。
- **附加规则是「遵守但不得越界」**：说明只修正对应关系，不能改写输入事实（文件数、话数、首播日、文件名），也不能突破候选条目 / 官方集的取值范围——否则一次笔误就能让模型编出不存在的 id。
- **`preview` 每一季都走模型**：规则「能确证」只代表集号碰巧对得上，不代表归属正确（OVA / 特别篇 / 发布组编号 / 少集补位都可能同号不同集），所以不再等规则失败才调模型；规则仅在模型调用失败或没返回有效映射时兜底。有 `hint` 时再把附加规则拼进 system，并计入下面的限额。
- **限额**：`hint-limit.ts` 是进程内滑动窗口，同一系列 `HINT_MAX_ATTEMPTS`（5）次 / `HINT_WINDOW_MS`（10 分钟），`match` 与 `preview` 合并计数；只在 `hint` 非空时 `consume()`，超限抛 400 并给出「请 N 秒后再试」。不带说明的重新匹配不计次、不受限。
- **可观测**：结果里会多一条季级 warning（`已按补充说明重新对齐` / `按补充说明重新对齐失败（原因）…`）；日志只记 `hinted: true/false`，不记说明正文。
- `normalizeHint()` 是唯一的归一化入口（trim 后为空 = 未填写），控制器与编排层共用，避免「空字符串算不算提示」出现两种答案。

## 顺序基准

本地文件的遍历顺序（给模型看的文件顺序、未匹配文件的末尾排序）取自文件名解析结果；**最终预览排序按有效集数分组**（有集数的按集数升序在前，无集数的按映射到的官方 `order` 依次在后），官方数据只提供标题与对应关系。

1. `parseEpisodeNumber()` 按可靠性从高到低解析集号：`SxxEyy` → 「第 N 话」→ 方括号/圆括号编号 → ` - N` → 前缀编号；分辨率、编码、音轨、年份、CRC 会被过滤。
2. **解析出的编号只用于排序和给模型当提示，不代表官方集号。** 磁力原名（`[组名] 作品名 - 05 [1080p][AVC]`）里的数字属于发布组习惯；`00-特别篇.mp4` 的 00 也可能只是编号习惯。归属判定不在规则层做（见下节）。
3. `orderLocalFiles()`：有集号的按集号升序（0 在最前），无集号的按自然序追加到末尾。**不能用字符串排序**：`[Studio GreenTea] ... S3 [09]` 会排到 `01.mp4` 之前，混排目录整季错位。
4. 无集号的文件不插入正片中间：位置无法从名字确定，交人工处理。

## 规则兜底对齐

**每一季预览都先把「文件 → 官方剧集」交给模型分析**；`alignByRules()` 只做确证、不做推断，仅在模型调用失败或没返回有效 `map` 时作为兜底，不去和模型抢着配对。三条同时满足才给归属：文件名不带特别篇标记、集号能从文件名解析、集号在官方**正片** `sort` 里唯一存在（正片集号来自多个条目且重复时也不认，不能后一个覆盖前一个）。

1. 文件名带「特别篇 / SP / OVA / OAD / 番外」→ 该文件不归规则，记入原因；
2. 集号解析不出 → 记入原因；
3. 同号文件互相排斥，两个都不认（无法判断哪一个是真正的第 N 集）；
4. 集号不在官方正片里 → 记入原因（可能是特别篇、合并集，或编号体系不同）。

四条都通过才 `resolved: true`。任一条命中即 `resolved: false`，由模型接手；但 `assignments` 仍保留**已确证**的文件，模型不可用时不会被清空——预览里这些文件照常显示官方标题，其余标为「未匹配」等人工确认。

**只有正片条目的本篇（`kind === 'main'`）参与规则匹配**：正片条目的特别篇（`type=1`）与 OVA / OAD / 剧场版等独立条目属于另一套编号体系，不参与正片集号表，只在 `notes` 里分别提示数量与「已排在正片之后并未参与规则匹配」。

**提示词契约（`prompts.ts`）**：

- `ALIGN_SYSTEM` 的输入 `o`：正片行仍为 `[id, 集号, 标题]`，其余为 `[id, 标记, 序号, 标题]`，标记为 `sp`（特别篇）或 `ova` / `oad` / 平台文案（剧场版等）；顺序即正片在前、特别篇其次、独立条目在后。
- 规则 3 / 4：文件名含特别篇 / SP / OVA / OAD / 番外，或归属的是独立条目（ova / oad / 剧场版等）时不得仅凭编号塞给正片，按文件名语义找对应标记的官方集、找不到返回 `null`；非正片标记各有自己的编号体系，不得仅因序号相同配给正片文件，本地文件数少于正片数时优先视为缺集，不拿额外集补位。
- **结果可带 `kinds`**（仅 `hint` 非空时提示词里追加 `ALIGN_HINT_RULES`）：说明要求给某些文件标记集类型（特别篇 / OVA / OAD 或自定义短文案）时，模型在 JSON 里加 `kinds: {"f8":"ova"}`，键必须是输入中的文件编号；未要求时不要输出该字段，kinds 不影响 `map` 的归属判定。说明里「不要取集号 / 不要写集数数字」只是让非正片文件按类型显示，不改归属。`parseAlignResult()` 只采纳指向输入文件、值是非空字符串且已对应到官方集、非 `main` 的项（`sp` 与中文预设文案归一成预设值，其余过 `normalizeEpisodeKind()`）；未知文件编号告警后忽略。`buildSeasonPreview()` 仅在 AI 生效时应用 `aiKinds`，改类型后 `kind` 以说明为准，且按新类型归到非正片区。
- **结果可带 `numbers`**（同样只在 `hint` 非空时由 `ALIGN_HINT_RULES` 约定）：说明**明确要求指定某文件的集数数字**（如「序章集数标为第0集」）时，模型在 JSON 里加 `numbers: {"f8":0}`，键必须是输入中的文件编号、值为非负数字（含 `0` 与小数）；只是描述对应关系（「对应特别篇1、2」）不算指定集数，未明确要求时不要输出该字段，`numbers` 不影响 `map` 归属。`parseAlignResult()` 只采纳指向输入文件、非负有限数字且已对应到官方集的项；未知文件编号与非法值告警后忽略，未匹配官方集的文件静默忽略（不写集号）。`buildSeasonPreview()` 仅在 AI 生效时用 `aiNumbers` 覆盖默认集号口径（默认仅正片写官方 `sort`，非正片留空），显式指定集号的合并集不再按官方 `sort` 推断结束集号；指定值同时作为预览排序的有效集数（见上节，指定 `0` 即排到正片前），`kinds` 改成非正片会让该文件失去集数并回到无集数区。
- 不带 `hint` 时不追加附加规则（`buildAlignMessages()` 返回的 system 即 `ALIGN_SYSTEM` 本身，payload 结构不变）。`MatchCandidate.platform` 只随匹配结果返回供界面查看，`buildMatchMessages()` 的候选行仍保持 5 项，不增加提示词体积。
- **三套提示词共用紧凑结构**（`MATCH_SYSTEM` / `ALIGN_SYSTEM` / `TAG_SYSTEM`）：system 末尾只写一份输出协议（`只输出JSON，无解释/代码块：` + JSON 示例），user 只传 `JSON.stringify(payload)`，不重复输出指令；payload 行保持位置数组与空值占位（`date ?? ''` / `eps ?? 0` / 缺失集号 `-1`）。正文用短句与 `1..N` / `≤3` / `≤80` 等记号压缩，但必须保留全部输入字段含义、取值范围与兜底规则；`MATCH_SYSTEM` / `ALIGN_SYSTEM` 本身不含 `补充说明` / `kinds` / `numbers` 字样，这些只由 `*_HINT_RULES` 在 `hint` 非空时追加。改文案时同步更新校验逻辑与 `test/server/bangumi-{prompts,tags}.test.ts`，新增键名或 payload 字段前先确认 `parse*Result()` 与输出示例一致。

`runPreview()` 对每个有文件的季都会调用一次模型（不再只在 `hint` 存在或规则失败时调用），且只传该季的文件与官方集。模型返回的映射要经过双射校验（每个文件一条、每条官方集最多用一次）；**只要返回了有效 `map` 就以模型为准**，哪怕整季都判无对应也不再用规则补配对。模型调用失败或没返回 `map` 对象时不影响整季：捕获后把原因写入季级 `warnings`，退回规则已确证的部分（`alignment: 'rule'` / `'partial'`）。

官方有、本地没有的集只写入 `missing` 供前端提示，不阻断对齐（用户没下载是正常状态）。`missing` 按**最终采用的**对应关系重算：AI 生效时不能沿用规则阶段的结论。

### 合并集（一个文件装了几集）

本地常见 `01-03.mp4` 这种把连续几集压成一个文件的命名。**是否需要合并、合并成什么标题，都交给模型判断**，后端不写任何规则：

- **触发条件**：合并判定随每季的对齐请求一起完成，不再为合并额外花请求；模型按规则 5 在同一个 `map` 里用数组表达，不需要时按单集返回。
- **提示词**：`map` 的值允许是 k 键数组，表示这个文件覆盖了连续几集；模型同时在 `titles` 里给出合并标题（保留各集要点、重复作品名只留一次、用「／」连接、不编造、≤80 字）。第 6 条明确「拿不准就按单集处理并写进 reason」，避免模型强行合并。
- **后端只做校验**：数组里每一项都必须是合法且未被占用的官方集，标题非空且不超长；不合格时告警，标题退回该文件的首集标题。
- **人工审核**：预览里给该行标「合并 N 集」，标题与覆盖集数都参与 diff，用户勾选后才会写入；未勾选即保持当前标题。
- **落库语义**：本地仍是一个文件一条集记录，合并文件取首个官方集的 `sort` 作为起始集数数字，覆盖的最后一集写进 `episodeNumberEnd`，界面据此显示「第 1-3 集」——只写起始值会让下一行直接从「第 4 集」开始，看起来像漏了两集。覆盖的官方集必须**连续整数**才写结束值（模型偶尔把 1、2、4 塞进一个文件，写「1-4」等于凭空多出一集）；`position` 是「有集号的在前、对不上的在后」这条顺序里的序号，覆盖的其余官方集只用于取标题与区间。
- **区间与集号同生命周期**：`updateEpisodeNumbers(updates, ends)` 对 `updates` 里每一项整体重写区间，没出现在 `ends` 里的集即「单集」，旧区间会被清掉；手动改集号（接口只收 `episodeNumber`）与换源还原资料都走这条路径，因此不会留下「文件已经不是合并集、标签还写着 1-3」。

## 预览与写入

- `preview` 的季内条目顺序按条目首播日期升序决定 `partIndex`，不使用前端传入顺序：split cour 的两个条目顺序错了，官方集序列会整体错位。
- `match` 结果附带本次实际检索的 `keywords` 与 `pages`，候选条目带 `platform`；`preview.subjects` 随预览返回每个已取回条目的原始概况：`platform`、`date`、`eps`、`totalEpisodes`、`tags`、`metaTags`、`summary` 与未按 `type` 过滤的原始剧集行 `episodes`（`id / type / sort / name / nameCn / airdate`）。这些字段只供前端 `BangumiDataPanel.vue` 对照填写补充说明，不参与 `diff` 与写入。
- 季资料（标题/描述/日期/状态/类型）直接取接口，不经模型；只有标签 → 类型需要整合：先按同名精确匹配，剩余交模型，避免把制作公司名塞成类型。
- 预览不返回 `series` 段：系列标题由用户在确认页自己填（初值是当前标题，「用条目名」只是快捷填入），
  简介/日期/类型/状态则是主季的投影，同步完成后自动跟随——两者都不需要再勾选一遍。
- 状态由官方剧集的 `airdate` 推导：首播在未来 → 4，仍有未播 → 2，全部已播 → 3，没有日期 → 0（不猜）。
- `apply` 把入参当作不可信输入：排序数组必须是该季全部集的一个排列（`validateOrder` 校验长度/重复/归属）、季与集必须属于该 series、类型必须落在 `seriesTypes` 范围、状态必须是可写状态。任一失败整次抛错，不做部分写入；写完后统一 `waitDataSave()`。
- **系列段只有标题、主季与图集**：`apply` 的 `series` 接受 `title`（用户确认的系列名，写系列自身）、
  `mainSeasonId`（用户为主系列选定的主季）与 `images`（主节点图集）。标题**不从条目标题推断**——
  那是季的名字（「XX 第二季」），推断错了会把首页卡片与导航标题一起改掉；缺省或空串表示不修改。
  主季同理：缺省表示不修改，归属（本系列或合并成员）在写入前校验，真正写入放在季资料之后，
  保证指针指向的季已经是这次同步的最终值。简介/日期/状态/类型仍是主季投影，
  同步只写季，也不在 `preview` 里返回 `series`，避免「勾了系列字段却写不进去」的假差异。
- **成员系列自己的一组字段**：`series` 只管主系列；合并组里每个成员另有自己的库文件与 `.img`，
  走 `memberSeries: [{ seriesId, title?, images?, mainSeasonId? }]`。三个字段互相独立：`title` 写系列自身、
  `images` 覆盖它自己的主节点图集、`mainSeasonId` 换成它自己的季。**为什么成员也要写标题与封面**：
  合并只是个展示聚合，取消合并后成员就是独立的一个系列；只在主系列那栏给「系列资料」，它取消合并后
  连自己的名字与封面都没有。校验三条：`seriesId` 必须在合并组里且不能是主系列（两处都能写等于让
  结果取决于执行顺序），`images` 必须是**那个系列** `.img` 里的引用（拿主系列的图顶替会被拒），
  `mainSeasonId` 必须是**那个系列自己的季**（只校验「在组内」会让成员拿到别人的季，投影读不到季、
  页头直接空掉）。标题与图集在季资料之前写，主季指针仍在季资料之后写。
- **自动主季只兜底**：用户没显式选时，`applyChangeSet()` 写完某季的 `subjectIds` 后，若该季所属系列还没有主季
  就把它设为主季（`Series.setMainSeason()`）；显式选择在最后覆盖它。提交空 `subjectIds` 且该季正是主季时 400，
  撤销只能删季目录。
- **`preview.seasons[].seriesMainSeasonId`**：该季所属系列**当前**的主季，供确认页按系列判断
  「与当前一致 / 将切换 / 将设为主季」，不能拿主系列的值当所有成员的值。
- **季资料与归属**：`seasons[]` 支持 `title / description / date / status / types / subjectIds / asEntry / hostSeasonId`。写入顺序固定：先 `updateProfile()`（简介/日期/状态/类型/绑定）→ 再 `updateEntry()`（独立/并入）。归属校验必须在任何写入之前完成：`updateEntry()` 自己也会校验，但那时资料已经落盘，抛错会留下「资料改了、归属没改」的半套状态。
- **`asEntry` 的语义**：只写 `true`（独立）或 `false`（并入指定季）；缺省不动归属。`true` 时清空 `hostSeasonId`；`false` 且 `hostSeasonId` 非空时目标必须存在、同系列、非自身且本身已独立，否则 400。
- **季的来源系列随预览返回**：`preview.seasons[]` 带 `seriesId`、`seriesTitle`、`seriesPath` 与 `seriesMainSeasonId`（该季所属系列的 id、标题、目录绝对路径与当前主季）。合并组里成员季有自己的目录，封面必须落到它自己的 `.img`；前端据此分组下载，不能一律用主系列。
- **季资料解析**：`preview` 每季返回 `profile`（标题/简介/日期/状态/类型），都取自该季**首个条目**；类型标签按条目缓存，解析失败只把该季类型留空并附告警，不阻断整次预览。没有绑定条目的季不会出现在预览里（前端只给它「并入」选择器）。
- 集标题与集类型（`kind`）在同一个循环里写：`episodes[].kind` 有值时才调用 `updateKind()`，缺省表示保持用户当前设置，不会被批量同步覆盖。详见 `docs/modules/web/detail-episode-kind.md`。

## 封面下载

`POST /data/series/:seriesId/images/download`，入参 `{ subjectIds, sizes }`：

```jsonc
// 请求
{ "subjectIds": [12345, 67890], "sizes": ["large", "common"] }
// 响应
{ "created": [".img/c414cd0e204de974.jpg"],
  "skipped": [".img/8f2a51d0b7c34e19.png"],
  "failed": [{ "subjectId": 12345, "size": "common", "message": "下载失败（HTTP 502）" }],
  "refs": [
    { "subjectId": 12345, "size": "large", "reference": ".img/c414cd0e204de974.jpg" },
    { "subjectId": 67890, "size": "common", "reference": ".img/8f2a51d0b7c34e19.png" }
  ] }
```

- **地址由服务端解析**：前端只给条目 id 与尺寸，图片 URL 取自 `/v0/subjects/:id`。接受前端传 URL 等于把域名白名单交给调用方。
- **白名单**：https 且主机名是 `bgm.tv` 或其子域；重定向最多 3 跳，**每一跳都复检**（首跳合法不代表终点合法）。代理与 UA 复用 Bangumi 设置。
- **校验**：`Content-Type` 必须与内容嗅探一致（`sniffImageType()` 走 `file-type` 的 `fileTypeFromBuffer()`，只收 jpg/png/webp/gif、APNG 按 png），`image-size` 读头部得到宽高并比对 `server.imageMaxPixels`；下载体积上限 `server.imageMaxDownloadBytes`，在收流过程中超限即中止。
- **文件名**：**内容哈希** `<sha256 前 16 位>.<ext>`，扩展名只由嗅探结果决定。同一张图在任意系列、任意次同步下都落到同一个名字：下载后先算哈希，`readImageFile()` 到同名文件且能通过校验 → `skipped`（不再写第二份）；同名文件损坏 → 重新下载覆盖。写入先落 `.img/.download-*.part` 再 `rename`。**不再按 `bgm-<条目>-<尺寸>` 前缀找旧文件**——那个命名无法在不下载的情况下得知内容，也没有跨系列去重能力。
- **`refs` 映射**：响应附带「条目 + 尺寸 → 引用」，文件名不再是可反推的格式，前端选择面板必须按它回填。
- **串行**：一次同步最多几十张，并发只会打满带宽且让失败顺序不可复现；单张失败不阻断其余。
- **一次只落一个系列**：文件写到路径上 `:seriesId` 的 `.img`。合并组同步时前端按「节点所属系列」多次调用（成员季传它自己的系列 id），同一条目的同一档在不同系列会各存一份**同名（同哈希）**文件——各自的 `.img` 相互看不到；内容相同的文件在同一个 `.img` 里只存一份。
- **只落文件、不改引用**：引用由随后的一次 `apply` 写入（见下条），用户取消同步只会留下未被引用的文件。

`apply` 的图集字段：

| 位置               | 语义                                                           | 校验                                                             |
| ------------------ | -------------------------------------------------------------- | ---------------------------------------------------------------- |
| `series.images`    | 主节点图集，提供即覆盖，空数组 = 清空（`series` 段现在只有它） | 每项都必须存在于主系列 `.img/`，任一无效整次拒绝                 |
| `seasons[].images` | 该季图集，提供即覆盖，空数组 = 解绑                            | 每项都必须存在于**该季所属系列**的 `.img/`（成员季相对各自目录） |

写入用 `Series.replaceImages()` / `Season.updateImages()`：**严格版**（不静默丢项），与普通的「设置图集」入口（`updateImages()` 会过滤无效项）不是同一条路径。图集校验也排在所有写入之前，避免「资料改了、图集没改」。

## 错误与日志

- 上游 HTTP 非 2xx 由各 `client.ts` 的 `upstreamError()` 抛 502；拿到响应之前的失败（超时、代理不可用、DNS）由 `http.ts` 的 `toUpstreamError()` 转成 504 / 502，并把主机名写进消息——**不能让它回落成 500**：Koa 只处理 `ApiError`，其余异常没有 message，前端只能看到「请求失败」。
- 配置缺失抛 503（例如未配置 AI）。
- 所有状态码通过 `Status` 枚举引用，不写字面量。
- 日志用结构化字段：`series.bangumi.matched` / `previewed` / `applied`，只记 seriesId、季数、候选数、写入字段，不记提示词与密钥。

## 本地回归

`test/server/bangumi-*.test.ts` 的内联构造覆盖规则与编排；`bangumi-align.test.ts` 里有一组 `describe.skipIf(!hasRaw)` 的用例会读取 `.cache/bangumi-raw` 下的真实响应做回归——真实响应不入库，缺失时自动跳过。

## 相关文档

- `docs/changes/server/2026-11-27-bangumi-sync-api.md`
- `docs/changes/server/2026-11-27-bangumi-align-rules.md`
- `docs/changes/server/2026-11-27-ai-integration-prompts.md`
- `docs/changes/server/2026-11-27-env-file-path.md`
- `docs/changes/server/2026-11-27-http-upstream-errors.md`
