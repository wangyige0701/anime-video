# Bangumi 重新匹配 / 重新对齐复用前端会话缓存

- 日期：2026-12-16
- 模块：web / server
- 类型：功能
- 涉及模块：web、server

## 背景

在确认资料 / 确认剧集步骤点「重新对齐」、或只补写说明后重新匹配时，当前实现每次都会重新请求 Bangumi 搜索页、条目详情与剧集。实际上重新匹配 / 重新对齐只需要把补充说明带过去重走模型分析，Bangumi 原始数据可以沿用此前已经取回的成功响应；只有回到第 1 步新增了条目、增加关键词或页数时，缺失部分才需要重新请求。前端还需要能看见并手动清除这份会话缓存。

## 目标与取舍

- **缓存放前端**，由前端按页面生命周期常驻并随请求体回传，服务端只在本次编排中按需命中；不引入服务端跨请求缓存，便于前端控制、调试与主动清除。
- 前端缓存采用 **LRU**：CSR 页面生命周期内常驻（模块级内存 Map，不落库、不跨刷新），分别给搜索页（上限 200）与条目（上限 100）设容量；写入或命中都把该项提升到最近使用端，超限才淘汰最久未用项。
- 「清除缓存」只在**当前数据面板展示的请求能够实际命中至少一项缓存**时显示；分页请求按当前关键词与页数判断，只要任意一页在缓存里即可显示，其它关键词或无关缓存不算，避免出现「点了清除却没有可复用缓存」的无效入口。
- 缓存只记录成功请求；失败页面 / 失败条目继续由服务端重新请求。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/utils/bangumiRequestCache.ts` | 新建：搜索页 / 条目两类 LRU 会话缓存、计数与 `revision`、命中计数（只读不提升）、手动清空；搜索行裁剪为匹配与面板所需字段 | 前端常驻、命中提升、超限淘汰、支持面板显示与清除 |
| `web/src/components/detail/bangumi-sync/useBangumiSync.ts` | `loadMatch()` 回传 `searchCacheFor(keywords, searchPages.value)` 并记录响应搜索页；`loadPreview()` 回传 `subjectCacheFor(...)` 并记录响应条目 | 重新匹配 / 重新对齐按需带上已有缓存，响应回来再写回 |
| `web/src/components/detail/bangumi-sync/BangumiDataPanel.vue` | 缓存栏按当前匹配关键词 / 页数或预览条目命中数条件显示；显示本次可命中页数 / 条目数与「清除缓存」按钮；搜索页与条目带虚线「缓存」标记；顶部说明文案补充缓存含义 | 让用户确认哪些记录沿用缓存，并可手动清除 |
| `web/src/api/bangumi.ts`、`web/src/@types/bangumi-sync.d.ts`、`web/src/components/detail/bangumi-sync/scopes.ts` | `match` 增加可选 `searchCache`、`preview` 增加可选 `subjectCache`；响应记录增加 `cached?`；系列 / 季级 scope 透传 | 前端缓存随请求体发给服务端，系列与季级共用一套 |
| `server/src/schema/bangumi-sync.ts` | 四个 match / preview 请求 schema 接收可选 `searchCache` / `subjectCache`，保留原始行与详情字段 | 过 `@Validate()` 校验且不丢面板需要展示的字段 |
| `server/src/integrations/bangumi/sync.ts` | 新增 `BangumiSearchCachePage` / `BangumiSubjectCacheEntry`、`normalizeSearchCache()` / `normalizeSubjectCache()`；搜索页命中跳过 `searchSubjects()`，条目命中跳过 `getSubject()` / `getSubjectEpisodes()`，命中记录标 `cached: true` | 复用缓存时真正跳过 Bangumi 上游请求，非法缓存项丢弃并按正常流程重试 |
| `server/controller/BangumiController.ts` | 系列级与季级 `match` / `preview` 解构并透传 `searchCache` / `subjectCache` | 控制器接线 |
| `test/web/bangumi-request-cache.test.ts` | 覆盖记录 / 过滤、页数过滤、LRU 命中提升与淘汰、失败不缓存、可命中计数、手动清除 | 纯逻辑回归 |
| `test/server/bangumi-request-cache.test.ts` | 覆盖搜索页 / 条目命中不请求 Bangumi、缺失项与新增条目才请求、非法缓存忽略、schema 透传字段 | 服务端缓存复用与校验回归 |
| `web/AGENTS.md`、`server/AGENTS.md`、`docs/modules/{web,server}/bangumi-sync.md` | 同步缓存约定、请求字段与面板行为 | 模块文档与实现一致 |

## 实现要点

- **缓存键与命中**：搜索页键为 `keyword|offset`，条目键为 `subjectId`；`searchCacheFor(keywords, pages)` 按关键词与 `pages × BANGUMI_SEARCH_PAGE_SIZE` 过滤 offset，`subjectCacheFor(subjectIds)` 只取本次映射涉及的条目。两者取用时按 `get()` 提升 LRU；面板计数用 `countSearchCacheHits()` / `countSubjectCacheHits()`，只读 `peek()` 不改变顺序。
- **成功才缓存**：`rememberSearchRequests()` 只写 `ok` 的页；`rememberSubjectRequests()` 只写 `ok` 且 `detail.id === subjectId` 的条目。写入（含覆盖已有键）会提升为最近使用；超出上限时从 Map 队首淘汰最久未用项。
- **服务端校验与命中**：`normalizeSearchCache()` 校验关键词非空、offset / total 为合法非负数、每行 id 为正整数且 name 为字符串；`normalizeSubjectCache()` 校验 subjectId、详情 id 对应、`type === 2`（动画）及剧集 `id/type/sort` 为数字。非法项直接跳过并按正常流程请求上游，不会整次 400。命中记录带 `cached: true`，响应结构原有字段不变。
- **面板条件显示**：`BangumiDataPanel` 读取 `match.keywords` / `match.pages`（缺 keywords 时从 `searchRequests` 去重取）与 `preview.subjectRequests` 的 subjectId 计算本次可命中数量；总数 > 0 才渲染缓存栏，分页请求命中任意一页即显示，避免把其它关键词或无关系列的缓存当成可用缓存。`bangumiRequestCacheStats.revision` 在每次写入 / 淘汰 / 清空时递增，保证面板只读计算能随缓存变化刷新。
- **手动清除**：点击「清除缓存」调用 `clearBangumiRequestCache()` 清空两类会话缓存并同步计数，随后缓存栏隐藏；之后重新匹配 / 重新对齐或新增条目会重新请求 Bangumi。
- **不持久化**：缓存仅在当前 CSR 页面内存中常驻，关闭对话框、切换系列再回来仍保留，刷新页面即清空；不会写入 localStorage / IndexedDB。

## 行为变化与兼容性

- `POST /data/{series,season}/:id/bangumi/{match,preview}` 请求体新增**可选**字段 `searchCache` / `subjectCache`；旧前端不传时行为与之前一致。响应中的 `cached?: boolean` 为可选扩展字段。
- 首次匹配 / 预览仍会真实请求 Bangumi；之后不改变关键词、页数或条目时，重新匹配 / 重新对齐只重走模型分析。回到第 1 步新增条目、增加关键词或页数时只补请求缺失部分。
- 缓存不落盘，刷新页面、清空缓存或退出登录等关闭页面后不再保留；清除后下一次请求重新拉取。

## 验证

- `pnpm exec vitest run test/web/bangumi-request-cache.test.ts test/web/bangumi-sync.test.ts test/server/bangumi-request-cache.test.ts`：3 个文件 87 个用例通过。
- 全量 `pnpm exec vitest run`（本次跨前后端接口契约变更触发）：164 个文件通过，1 个历史遗留失败 `server/test/video.test.ts`（旧断言未随此前 `episodeNumberEnd` 加入 DTO 与「不补未编号集数字」的改动更新，与本次无关，未在本次顺带修改）。
- `pnpm --filter web type-check`、`pnpm --filter web build-only`、`pnpm --filter server exec tsc -p tsconfig.build.json --noEmit --skipLibCheck`：通过。
- `pnpm exec oxfmt`（改动源码与测试）、`node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs`、`git diff --check`：通过。
- 未做真实浏览器手工检查（当前环境未启动带 Bangumi 凭据的完整后端，面板显隐由 `countSearchCacheHits()` / `countSubjectCacheHits()` 纯函数与响应式 `revision` 驱动，已有单测覆盖判定逻辑）。

## 关联文档

- `web/AGENTS.md`「详情页 Bangumi 同步」
- `server/AGENTS.md`「Bangumi 数据同步」
- `docs/modules/web/bangumi-sync.md`「请求数据面板」「前端请求缓存」
- `docs/modules/server/bangumi-sync.md`「原始请求记录（请求数据面板核对用）」
