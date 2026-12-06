# 默认只搜主系列关键词，成员标题按需逐个勾选

- 日期：2026-12-06
- 模块：server
- 类型：优化
- 涉及模块：server、shared、web

## 背景

之前把「主系列标题 + 目录名 + 每个合并成员标题」全部拿去搜。多数系列的成员标题要么与主系列同名（去重后无变化），要么只差一个后缀（`无职转生 OVA`），候选高度重合——而请求数是 `关键词数 × 页数`，候选按条数计 token，多关键词在多数场景下就是纯消耗。

但成员并不总是同义：续作可能换了名字、OVA 是独立条目，不搜就真的搜不到。所以既不能「全加」也不能「全不加」，得让用户挑具体哪几个。

第一版做成了「是否纳入合并成员」的布尔开关，问题一样是粒度太粗：成员之间差别很大，勾上就全搜、不勾全不搜。改为**按成员逐个勾选**。

## 实现要点

- **关键词组装**（`resolveSearchKeywords(seriesName, seriesTitle, memberTitles, selectedMembers)`）：默认只取「系列标题 + 目录名」（去重后通常 1 个）；`selectedMembers` 会与真实成员标题**求交集**（trim 后精确匹配），前端传错或传空一律忽略，避免把搜索范围带偏；
- **入参**（`bangumiMatchSchema`）：`memberKeywords?: string[]`，每项 trim 后非空、单条 ≤ `HINT_MAX_LENGTH`、最多 10 项；
- **`runMatch` 参数收进 `MatchOptions { hint, pages, memberKeywords, onProgress }`**，不再堆位置参数；
- **UI**：搜索范围浮层里列出该系列的每个合并成员标题，各自一个原生 checkbox；空列表（没有合并成员）时整块不渲染。选中的标题随 `match` 发出，只在实际选了成员时带 `memberKeywords` 字段，默认值只在服务端表达；
- 原生 checkbox 而不是 `el-checkbox`：没有 indeterminate、无需聚合状态，`accent-color` 直接取主题色，也不会和浮层里的 Element 变量冲突。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server/src/integrations/bangumi/sync.ts` | `resolveSearchKeywords()` 改多选交集；`MatchOptions.memberKeywords` | 关键词按用户勾选组装 |
| `server/src/schema/bangumi-sync.ts` | `memberKeywords: string[]`（trim、非空、≤10） | 入参校验 |
| `server/controller/BangumiController.ts` | 读取选择并传入 `MatchOptions`，日志记入选个数 | 候选偏少时能确认是不是一个都没勾 |
| `web/src/api/bangumi.ts` | `BangumiMatchOptions.memberKeywords`，仅非空时发送 | 默认只在服务端 |
| `web/src/components/detail/bangumi-sync/SearchScope.vue` | 成员标题多选列表 | 唯一入口，仍在浮层内，不占布局 |
| `web/src/components/detail/bangumi-sync/{MatchStep,SyncDialog}.vue`、`useBangumiSync.ts` | 透传 `memberTitles` 与选中值 | 两步都能改 |
| `test/server/bangumi-search-pages.test.ts` | 新增 4 例 | 默认不含成员、只加勾选的那几个、忽略未知与空白、schema 只收非空字符串数组 |

## 行为变化与兼容性

- 默认请求的关键词从「最多 3–4 个」降到「通常 1 个」，请求数与候选 token 同比例下降。
- 需要某个成员参与搜索时勾上它，行为与之前一致；`memberKeywords` 不传就是默认（不含任何成员）。
- 接口向后兼容：字段可选，旧客户端不传即默认行为。

## 验证

- `pnpm exec vitest run test/server/bangumi-search-pages.test.ts`：24 例通过（新增 4 例）。
- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck`、`pnpm --filter web type-check`、`node scripts/check-vue-tags.mjs` 通过。
- 未验证：真实库上勾选前后的候选差异——本机没有 Bangumi 配置，逻辑由单测覆盖。

## 关联文档

- `docs/modules/server/bangumi-sync.md`「搜索范围（按次配置）」；
- `docs/modules/web/bangumi-sync.md`「搜索范围」小节；
- `server/AGENTS.md`、`web/AGENTS.md` 的 Bangumi 同步条目。
