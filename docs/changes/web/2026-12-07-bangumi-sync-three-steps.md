# 同步确认页改为三步：新增「确认资料」与独立展示

## 背景

设计 `02` 第三节要求同步确认页从两步改成三步：匹配 → **资料** → 剧集。当前实现只有「匹配 / 确认变更」两屏，且第 2 屏把系列字段、季标题、集标题混在一起：

- 季资料（简介 / 上线时间 / 类型 / 状态）没有任何入口；
- 没有任何地方能提交 `asEntry`，同步永远无法让一个有绑定数据的季独立成卡；
- 系列字段与季标题只出现在剧集屏，与「资料」这一概念错位。

服务端同批补上了 `preview.profile` 与 `apply.seasons[]` 的资料/归属字段（`server/2026-12-07-bangumi-season-profile-apply.md`）。

## 改动

- 新增 `web/src/components/detail/bangumi-sync/ProfileStep.vue`（第 2 步）：
    - 顶部「系列信息」分组（从 `PreviewStep` 移入），逐字段「当前 → 改为」；
    - 每个季一组：先一行「独立展示」开关，再列季标题 / 季简介 / 上线时间 / 类型 / 状态；简介用多行完整展示，不截断；
    - 行尾一致性与配色沿用 `PreviewStep` 的 `state--same` / `state--diff`、`d-3` 变化底、`d-4` 分组底，主题切换不引新硬编码色。
- `PreviewStep.vue` 收敛为纯「剧集」步骤：删除系列信息分组与季标题行（同一字段不能两屏都能改），保留集标题、集类型、重排与补充说明。
- `SyncDialog.vue`：步骤条改 1/2/3（匹配 / 资料 / 剧集）；第 1 步页脚给「取消 / 上一步 / 下一步：剧集」，第 2 步给「取消 / 上一步 / 重新对齐 / 应用 N 项」；`back` 按当前步骤回对应屏。
- `useBangumiSync.ts`：`step` 语义改为 0/1/2；新增 `profileRows`（每季字段值 + 是否一致 + 是否勾选 + 归属开关，模板不做嵌套判断）、`setSeasonProfileField()`、`setSeasonEntry()`、`toEpisodeStep()` / `toProfileStep()`。
- `utils/bangumiSync.ts`：
    - `BangumiSeasonSelection` 增加 `profile`（简介/日期/状态/类型）与 `entry`；
    - 快照增加季的 `title/description/date/status/types/asEntry/subjectIds`，`diffPreview()` 逐项对比，`createSelection()` 默认勾选有值的资料字段、默认把预览里的季设为独立（已独立的 `entry` 禁用）；
    - `buildApplyInput()` 输出季资料字段与 `asEntry: true`（取消勾选表示保持原归属，不写 `false`）；
    - `summarizeSelection()` 增加「季资料」与「独立展示」两类计数，页脚汇总同步展示。
- `web/src/@types/bangumi-sync.d.ts`：补 `BangumiPreviewSeasonProfile`、apply/result 新字段。

## 验证

- `pnpm exec vitest run test/web/bangumi-sync.test.ts`：49 例通过（新增「资料默认勾选」「已独立不重复提交」「资料步骤按钮组」等用例，更新快照与 diff 断言）。
- `pnpm --filter web type-check` 通过。
- `node scripts/check-vue-tags.mjs` 通过。

## 备注

第 2 步出现的季都由服务端 `preview` 过滤过（只含有 `subjectIds` 的季），前端不再自行判断。字段各自独立勾选，设计里没有「必须填齐标题/简介/标签才能独立」的限制；空值默认不勾，避免把缺失写成清空。
