# 蜜柑字幕组归属改为按组 RSS，不再用标题前缀反推

- 日期：2026-12-20
- 模块：server
- 类型：修复

## 背景

真实反馈「名侦探光之美少女」从蜜柑取数时丢失片源：FSD粉羽社第 43 集（标题 `FSD粉羽社】…` 缺左 `【`）丢失、`EP27 v2` / `EP05v2` 等 v2 版本归属错误；「上次来源」还曾记成发布者前缀 `黒ネズミたち`。

用 2026-12-20 真实快照（`mikanani-search-zh.xml`、`bangumi-3883.xml`、`bangumi-page-3883.html`、`sub-6/202/614/615/370.xml`）核对：

- 按标题前缀映射会把缺左括号的 43 集解成空前缀，与 `生肉/不明字幕` 冲突；`EP27 v2` 是发布者自由命名，`parseEpisodeNumber` 不应为它扩规则；
- 站点 `/RSS/Bangumi?bangumiId=3883&subgroupid=614` 返回 FSD粉羽社 44 条（含 43 集），`subgroupid=202` 返回生肉/不明字幕 84 条（含两条 v2）；条目页也标明「字幕组：生肉/不明字幕」。

## 目标与取舍

- **字幕组归属只认结构化接口**：番剧页左侧锚点给出 `id + 显示名`，再按 `/RSS/Bangumi?bangumiId=<id>&subgroupid=<组id>` 逐组拉取，返回条目直接带 `subgroupId` / `subgroupName`；
- HTML 改由 `parse5`（HTML5 成熟解析器）取 DOM，不再用正则扫标签；`server/package.json`、`pnpm-lock.yaml` 通过 `pnpm --filter server add parse5` 更新；
- 按组 RSS 上限 16 组（按页面顺序，最近活跃组在前）、并发用设置里的 `concurrency`、缓存 10 分钟（未过期命中移到队尾，失败/空结果不缓存）；超限或失败的组不标注，条目仍由全局番剧 RSS 合并，前端退回前缀展示；
- 同一 hash 被两个不同组返回时视为冲突，不标注；保留的关键词条目也按 hash 映射补上组标注；
- 删除 `applyGroups()` 前缀映射；`groupPrefixOf()` 改为逐字符状态机，只认同种闭括号、组名内出现任何括号即中止、缺左括号不猜，仅用于 `groupName` 展示兜底；`parseEpisodeNumber()` 保持原规则（已撤回此前为 `EP`/缺右括号加的扩展）。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server/src/integrations/mikan/groups.ts` | 用 `parse5` 解析番剧页只取 `{id,name}`；新增 `fetchMikanSubgroupFeed()` 与按组 RSS 缓存 | 归属来自站点结构化分组接口，不解析标题 |
| `server/src/integrations/mikan/search.ts` | `expandByBangumi()` 拉取并按组 RSS，按 hash 打组标注；删除 `applyGroups()` | 修复 43 集与 v2 丢失 / 错归 |
| `server/src/integrations/mikan/rss.ts` | `groupPrefixOf()` 改状态机；更新 `subgroupId/subgroupName` 注释 | 不猜缺左括号，避免跨段误匹配 |
| `test/server/mikan-search.test.ts`、`mikan-groups.test.ts`、`mikan-rss.test.ts` | 按新接口重写用例，新增畸形标题、按组失败、同 hash 冲突、番剧页失败降级用例 | 锁住结构化归属与降级语义 |
| `server/package.json`、`pnpm-lock.yaml` | `pnpm --filter server add parse5` | 添加成熟 HTML 解析器 |
| `server/AGENTS.md`、`docs/modules/server/download-source.md` | 同步新归属规则、请求步骤、安全结论与失败语义 | 长期约束 |

## 行为变化与兼容性

- 搜索请求数变为 3 + 按组 RSS 数（最多 16 组，10 分钟缓存）；接口返回结构与既有字段不变；
- 标题缺左括号、无前缀、v2 等条目只要站点按组 RSS 返回就能拿到正确 `subgroupId` / `subgroupName`；
- 集号解析不解析 `EP27 v2` 等自由命名，解析不到时 `episodeNumber` 缺省份（UI 显示「合集 / 其它」），归属不受影响；
- 按组 RSS 全失败时，仍返回全局番剧 RSS 的关键词合并结果，只是不带组标注。

## 验证

- `pnpm exec vitest run test/server/mikan-rss.test.ts test/server/mikan-groups.test.ts test/server/mikan-search.test.ts test/server/bangumi-align.test.ts test/web/last-source.test.ts`：65 项通过；
- 用真实快照（`search` + `episode-premature.html` + `bangumi-3883` + 番剧页 + `sub-*.xml`）跑临时集成用例：FSD 43 集 `{subgroupId:'614', subgroupName:'FSD粉羽社', episodeNumber:43}`；两条 v2 均为 `{subgroupId:'202', subgroupName:'生肉/不明字幕'}` 且 `episodeNumber` 缺省；
- `pnpm exec tsc --noEmit -p server/tsconfig.json --skipLibCheck`、`pnpm --filter web type-check` 通过；
- `pnpm --filter server build` 打包成功（含 `parse5`）。

- 后续全面复查（条目页 parse5 DOM、码位状态机、逐条容错、实体只解一次等）见 `docs/changes/server/2026-12-20-mikan-parse-audit.md`。

## 关联文档

- `docs/modules/server/download-source.md`
- `server/AGENTS.md`
