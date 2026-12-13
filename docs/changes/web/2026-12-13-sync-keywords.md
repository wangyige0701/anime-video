# 同步面板：季标题、自定义多关键词、候选按钮宽度

## 1. 季面板标题改用季标题

- 服务端 `MatchSeasonResult` 增加 `title`（来自 `LocalSeasonInput.title`），前端 `BangumiMatchSeason` 同步。
- `MatchStep.vue` 面板标题渲染 `season.title || season.path`；目录名只在标题为空时兜底。
- 合并组里不同系列可能有同名季标题，用文件数与会话里的样例文件名区分（`path` 仍留在数据里）。

## 2. 自定义关键词（可多个，各自检索一轮）

### 服务端

- `shared/bangumi-search.ts`：新增 `BANGUMI_CUSTOM_KEYWORDS_MAX = 8`、`BANGUMI_KEYWORD_MAX_LENGTH = 40` 与 `normalizeCustomKeywords()`（trim、丢空/超长、按条数截断）。
- `resolveSearchKeywords()` 新增 `customKeywords` 参数：**不参与成员白名单**，与勾选标题合并后交给 `buildKeywords()` 去重。
- `runMatch()` 的 `MatchOptions` 增加 `customKeywords`；`match` 的两个 zod schema（系列级 / 季级）都接受该字段。
- 系列级控制器把「合并成员标题 + 本地季标题」作为可勾选的候选标题（`keywordOptions`），并把 `customKeywords` 原样传给编排层；季级同样接收 `customKeywords`。
- 每个关键词各检索一轮（`searchCandidates()` 本来就是关键词间并发），进度与候选池按关键词数自然增长。

### 前端

- `SearchScope.vue`：原来的「成员标题」块改为「候选关键词（成员 + 季标题）」，并新增「自定义关键词」：输入框 + 添加按钮，回车即入列，胶囊可移除，重复词忽略，空串禁用；文案说明「每个关键词都会单独检索一轮」。
- `SyncDialog.vue` 用快照里的季标题 + `mergedTitles` 生成 `keywordOptions`；`useBangumiSync` 新增 `customKeywords`，随 `match` 请求发出；季级 scope 也透传。
- `api/bangumi.ts` 的 `BangumiMatchOptions` 增加 `customKeywords`，`matchSeasonBangumi` 同样接受。

## 3. 候选按钮按容器宽度换行

`ProfileStep.vue` 的「用条目名」候选按钮 `max-width: 22em` → `max-width: 100%`：单个按钮最多占满容器宽度，超出后按钮内部换行、按钮之间再换行；不再是「两个按钮各占一半、长标题被提前截断」的观感。

## 验证

- `test/server/bangumi-search-pages.test.ts`：新增自定义关键词归一化 2 例、`resolveSearchKeywords` 1 例、schema 1 例，共 29 例通过。
- 双端 `vue-tsc` / `tsc --noEmit` 通过。
- 文档同步：`docs/modules/web/bangumi-sync.md`、`docs/modules/server/bangumi-sync.md`。
