# Bangumi 请求数据展示全部原始请求与补充说明入口优化

- 日期：2026-12-15
- 模块：web
- 类型：优化
- 涉及模块：web / server

## 背景

请求数据面板此前只展示去重后的候选与当前季涉及的条目摘要，用户无法核对「每个关键词每一页真正拿回了什么」；面板本身用原生滚动条、表头随内容滚走、关闭按钮是字符 `×`，窄列里长文本也容易挤成一团。补充说明方面：首次同步的说明页没有输入入口、本地保存的说明打开后仍收起、提示文案直接铺在标题行里占位。

## 目标与取舍

- **服务端记录真实请求的原始响应**：不新增接口、不重复请求，把 `collectSubjectPages()` 与 `loadSubjects()` 每次请求（含失败）的回调汇总进返回结果，界面只读展示，不重算、不裁剪。
- **面板展示「所有请求的所有数据」**：搜索按关键词 × 页列出每一页的原始行（保留重复、未选中与失败请求），条目按被请求列表列出完整原始详情与全部原始剧集；响应字段在拿到时记录，避免事后从去重结果反推。
- **面板滚动约束**：头部（标题 + 收起按钮）固定在滚动区外，只有内容区用 `el-scrollbar`（上限由 `.sync-inspector` 的 `--panel-scroll-max` 给出，窄屏堆叠同步切换）；不再写原生滚动条。展开时面板宽 360px、对话框加宽到 `min(1260px, 94vw)`。
- **图标与提示按规范**：面板关闭按钮换成 `DArrowRight`，顶部「Bangumi 数据」开关换成 `Document`，动作提示统一用 `el-tooltip`；补充说明提示改成标题后的问号图标（`QuestionFilled`）悬浮展示，不再直接铺在标题行。
- **补充说明入口与默认展开**：首次同步的说明页（`.intro`）加入 `SyncHint` 绑定 `matchHint`；`SyncHint` 在 `text` 非空时自动展开，本地恢复出保存的说明时直接展示，用户手动收起后不会被反复拉起。

## 涉及文件

| 文件                                                                       | 改动                                                                                                                                | 原因                                             |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `server/src/integrations/bangumi/sync.ts`                                  | 新增 `BangumiSearchRequest` / `BangumiSubjectRequest`；`MatchResult.searchRequests`、`PreviewResult.subjectRequests` 与季级透传     | 记录每个关键词每页、每个条目的原始响应与失败原因 |
| `server/src/integrations/bangumi/sync.ts`                                  | `collectSubjectPages()` / `searchCandidates()` 增加请求记录回调；`loadSubjects()` 记录成功与失败详情                                 | 失败请求与未选中条目也要能看到                   |
| `web/src/@types/bangumi-sync.d.ts`                                         | 同步声明原始搜索行、原始剧集行、请求记录类型                                                                                        | 前端只读消费                                     |
| `web/src/utils/seasonBangumiSync.ts`                                       | `toSeriesPreviewResult()` 透传 `subjectRequests`                                                                                    | 季级预览共用同一份请求数据                       |
| `web/src/components/detail/bangumi-sync/BangumiDataPanel.vue`              | 重写：分组展示全部搜索请求与条目请求；`el-scrollbar` 滚动 + 固定头部；`DArrowRight` 关闭；行内两行布局                            | 满足「所有请求的所有数据」与可读性               |
| `web/src/components/detail/bangumi-sync/SyncDialog.vue`                    | 图标换 `Document` + `el-tooltip`；`.intro` 增加 `SyncHint` 首次入口；面板宽度/滚动上限变量                                           | 首次同步可写说明、面板布局与图标规范             |
| `web/src/components/detail/bangumi-sync/SyncHint.vue`                      | 提示改为问号图标 + `el-tooltip`；`text` 非空时自动展开                                                                              | 本地有说明默认展示、提示不挤占标题行             |
| `test/server/bangumi-search-pages.test.ts`                                 | 补请求记录（成功/失败）与 `searchCandidates` 透传用例                                                                               | 覆盖搜索请求记录                                 |
| `test/server/bangumi-subject-requests.test.ts`                             | 新增条目请求记录用例（成功、不存在、非动画）                                                                                        | 覆盖详情/剧集原始记录与失败保留详情               |
| `test/server/bangumi-season-scope.test.ts`、`test/web/season-bangumi-sync.test.ts` | 补 `subjectRequests` 透传断言                                                                                                       | 季级预览与适配层同步                             |
| `web/AGENTS.md`、`docs/modules/web/bangumi-sync.md`、`docs/modules/server/bangumi-sync.md` | 明确禁止原生滚动条、面板展示全部原始请求与固定头部、补充说明默认展开/问号图标/首次入口、原始请求字段说明                            | 文档与实现一致                                   |

## 行为变化与兼容性

- `match` / `preview` 响应只增字段（`searchRequests` / `subjectRequests`），旧客户端忽略即可；失败的搜索页与条目请求也会出现在记录里。
- 面板不再渲染 `MatchResult.candidates` 的独立列表（去重后的候选数仍在块头显示），原始搜索请求已完整包含全部行。
- 补充说明在本地有保存内容时默认展开，可能让匹配步骤顶部看起来更高；手动收起仍可恢复一行。
- `BangumiDataPanel` 不再写原生滚动条，改由 `el-scrollbar` 承担滚动；面板展开宽度 360px。

## 验证

- `pnpm exec vitest run test/server/bangumi-search-pages.test.ts test/server/bangumi-subject-requests.test.ts test/server/bangumi-season-scope.test.ts test/server/bangumi-sync.test.ts test/server/bangumi-prompts.test.ts test/server/bangumi-align.test.ts test/web/bangumi-sync.test.ts test/web/season-bangumi-sync.test.ts test/web/bangumi-search-preferences.test.ts test/web/storage-schema.test.ts test/web/bangumi-image-pick.test.ts`
- `pnpm --filter web type-check`
- `pnpm --filter web exec vite build`
- `node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs`、`git diff --check`
- 未做浏览器截图验证：面板布局按 flex / `el-scrollbar` 约束实现，待实际同步时确认窄屏与长列表表现。

## 关联文档

- `web/AGENTS.md`（滚动条禁令、请求数据面板、补充说明）
- `docs/modules/web/bangumi-sync.md`（请求数据面板、补充说明与重新计算）
- `docs/modules/server/bangumi-sync.md`（原始请求记录）
