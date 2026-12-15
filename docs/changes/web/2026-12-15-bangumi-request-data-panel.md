# Bangumi 同步请求数据同级面板

- 日期：2026-12-15
- 模块：web
- 类型：功能
- 涉及模块：web / server

## 背景

同步确认流程里需要对照 Bangumi 接口实际返回的数据填写「补充说明」（比如条目平台、原始剧集 `sort` / `type`、简介与标签），但此前对话框只展示匹配后的结论，用户无法确认请求究竟带回了什么。面板还不能遮挡同步弹窗，需要与步骤内容同级并排、两边同时可操作。

## 目标与取舍

- **不新增接口、不重复请求**：给已有 `match` / `preview` 结果补字段，面板只读展示这次流程真实用过的数据；另开查询接口会多一轮 Bangumi 请求，还可能因为上游变化与当前结果对不上。
- **面板挂在对话框内部右侧**（`SyncDialog.vue` 的 `aside.sync-inspector`），不是嵌套弹窗：不遮罩主流程，步骤与面板各自滚动，可同时操作。展开时用 `:has(.sync-dialog.is-inspecting)` 把对话框加宽到 `min(1220px, 94vw)`。
- 窄窗口（`max-width: 900px`）下把面板堆到主流程下方，避免把左侧步骤压得过窄；同步入口本身只面向电脑端。
- 原始剧集行默认展开（诊断 OVA 排序/分类时最常看它），条目 `tags` 可能上百条，默认折叠。

## 涉及文件

| 文件                                                                                       | 改动                                                                                                                                                                          | 原因                                                                             |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `server/src/integrations/bangumi/sync.ts`                                                  | `MatchResult` 增加 `keywords / pages`；`MatchCandidate` 增加 `platform`；`PreviewSubject` 增加 `platform / date / eps / totalEpisodes / tags / metaTags / summary / episodes` | `runMatch()` 返回实际检索参数，`runPreview()` 返回原始条目概况与未过滤的剧集行   |
| `server/src/integrations/bangumi/prompts.ts`                                               | `MatchCandidate` 增加 `platform`                                                                                                                                              | 类型与返回对象对齐；不进入 `buildMatchMessages()` 的候选行，不增加提示词体积     |
| `web/src/@types/bangumi-sync.d.ts`                                                         | 同步声明新增字段与 `BangumiPreviewSubjectEpisode`                                                                                                                             | 前端只读消费，不重复推断规则                                                     |
| `web/src/components/detail/bangumi-sync/BangumiDataPanel.vue`                              | 新建只读面板                                                                                                                                                                  | 展示匹配请求（关键词、页数、候选）与条目详情（平台、话数、标签、简介、原始剧集） |
| `web/src/components/detail/bangumi-sync/SyncDialog.vue`                                    | 顶部「Bangumi 数据」开关、右侧 `aside.sync-inspector`、对话框加宽与面板布局                                                                                                   | 同级并排、不遮挡主流程                                                           |
| `docs/modules/web/bangumi-sync.md`、`docs/modules/server/bangumi-sync.md`、`web/AGENTS.md` | 补面板职责、字段来源与布局约束                                                                                                                                                | 文档与实现一致                                                                   |

## 实现要点

- `runMatch()` 的 `keywords` 是本次实际参与检索的关键词列表，`pages` 是每词页数；候选由 `normalizeCandidates()` 带回 `platform`，面板据此区分 TV / OVA / 剧场版等条目。
- `runPreview()` 在已加载的 `details` / `episodes` 上补齐每个条目的原始概况；`summary` 复用 `stripSummary()` 去掉 `[url]` 标记，`episodes` 不过滤 `type`，界面按 0 本篇 / 1 特别篇 / 2 OP / 3 ED / 4 PV / 5 MAD / 6 其他 标出。
- 这些字段只用于查看，不参与 `diffPreview()` / `createSelection()` / `buildApplyInput()`，写入行为完全不变。
- 面板内部由 `.data-panel` 自己 `overflow-y: auto`：`.sync-inspector` 是限制最大高度的 flex 列（`max-height: calc(80vh - 110px)`），不能用子元素 `height: 100%` 去撑一个高度为 auto 的父级，否则长内容会被 `overflow: hidden` 直接裁掉。
- 列表行用 flex 而非固定列 grid：候选的 `platform` 可为空，固定四列会在缺平台时把标题和日期错位。

## 行为变化与兼容性

- 接口响应只增字段，旧客户端忽略即可；不带 `hint` 的匹配/预览不再额外请求 Bangumi。
- `BangumiDataPanel` 展示的条目 `eps` 为 0 时不再显示「本篇 0 话」，按上游缺省处理。

## 验证

- `pnpm exec vitest run test/server/bangumi-sync.test.ts test/server/bangumi-prompts.test.ts`（含候选平台、`buildOfficial` 平台透传）
- `pnpm --filter web type-check`
- `pnpm --filter web exec vite build`（SFC / SCSS 编译通过）
- `node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs`
- 未做浏览器手工截图验证：面板布局按 flex / 滚动约束实现，交互为纯展示，待实际同步时确认窄屏堆叠与展开宽度。

## 关联文档

- `web/AGENTS.md`（详情页 Bangumi 同步）
- `docs/modules/web/bangumi-sync.md`（请求数据面板）
- `docs/modules/server/bangumi-sync.md`（预览与写入）
