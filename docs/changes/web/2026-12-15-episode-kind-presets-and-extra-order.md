# 集类型标记扩展（特别篇 / OVA / OAD / 自定义）与 OVA 排序修正

- 日期：2026-12-15
- 模块：web
- 类型：功能
- 涉及模块：web / server / shared

## 背景

1. 集类型此前只有 `main` / `special` 两种，详情页标签只能点击在「正片 ↔ 特别篇」间切换；实际还有 OVA、OAD 等类型，且用户希望可自行标记其它文案，并能取消设置。
2. 已确认的排序问题：某一季把 OVA 与正片放在一起时，AI 可能把某个文件匹配到 OVA 条目的剧集，然后把 OVA 系列自己的集号（常从 1 开始）直接用于排序，导致 OVA 被插进正片中间，整季顺序混乱。需要从数据层把正片与 OVA/剧场版等独立条目分开排序，并在提示词层约束模型不要把非正片标记的官方集当正片匹配。

## 目标与取舍

- **集类型不做自由枚举**：预设保留 `special / ova / oad`，其余存用户输入文案（trim、折叠连续空白、上限 20 字）；`main` 表示不设置。历史数据缺省按 `main`，不迁移。
- **类型由数据推导，不额外调用 AI**：同步预览里官方集自带的分类（正片条目 `type=0 → main`、`type=1 → special`；平台为 OVA/OAD/剧场版等独立条目 → 对应标记或平台文案）已经足够；只在 `ALIGN_SYSTEM` 增补规则，避免为「提供标记」再多花一次模型调用。
- **排序根因在读侧与提示词，不在写入侧**：给 `OfficialEpisode` 增 `fromMainSubject` 与季内统一 `order`，正片条目的剧集在前、额外条目的剧集在后，预览按 `order` 排序；`missing`、占位、`mainCount` 与规则对齐只认 `kind === 'main'`。
- 详情页选择面板用 `el-popover`，预设按钮 + 自定义输入 + 取消设置，沿用主题色 `color-mix` 选中态，弹层覆盖 Element 变量以适配深色主题。

## 涉及文件

| 文件                                                                                                                                         | 改动                                                                                                                                                                                                   | 原因                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `shared/episode-kind.ts`                                                                                                                     | `EpisodeKind` 放宽为 `main \| special \| ova \| oad \| (string & {})`；新增 `EPISODE_KIND_MAIN / EPISODE_KIND_MAX_LENGTH / normalizeEpisodeKind() / episodeKindLabel()`；`episodeKinds` 增加 OVA / OAD | 前后端统一归一化与展示文案，预设不区分大小写、中文预设文案也归一            |
| `server/src/schema/episode-fields.ts`、`server/src/schema/bangumi-sync.ts`                                                                   | `episodeKindValue` 校验非空、≤20 字、非 `unmatched`；apply 的 `kind` 改用该 schema                                                                                                                     | 接受预设与自定义标记，拒绝空值与预览占位                                    |
| `server/data/episode.ts`                                                                                                                     | 写入与读取配置统一 `normalizeEpisodeKind()`                                                                                                                                                            | 旧数据未知值归 `main`，自定义文案按上限截断                                 |
| `server/src/integrations/bangumi/align.ts`                                                                                                   | 新增 `isMainSubjectPlatform()`、`extraKindOf()`；`collectOfficialEpisodes()` 按正片/额外分桶并赋 `order`；`alignByRules()` 只认 main（重复 sort 记 `null`）并补额外剧集提示                            | 修正 OVA 排序与规则匹配串位                                                 |
| `server/src/integrations/bangumi/prompts.ts`                                                                                                 | `ALIGN_SYSTEM` 更新输入 `o` 的格式与规则 3 / 4；`buildAlignMessages()` 非正片行输出 `[id, 标记, 序号, 标题]`                                                                                           | 让模型区分正片与特别篇/OVA/剧场版编号体系，找不到返回 `null` 而非硬塞给正片 |
| `server/src/integrations/bangumi/sync.ts`                                                                                                    | `buildOfficial()` 带条目 `platform`；`buildSeasonPreview()` 按 `order` 排序、`missing` / `mainCount` / `numberOfficialSlots()` 只认 main                                                               | 预览顺序与缺集提示只针对正片                                                |
| `web/src/@types/bangumi-sync.d.ts`、`web/src/utils/bangumiSync.ts`、`web/src/data/episode.ts`、`web/src/utils/seasonBangumiSync.ts`          | 类型扩展；`sameEpisodeKind()` / `buildApplyInput()` / `writeDto` / `settle` 归一化；快照 `kind` 放宽                                                                                                   | 任意标记可预览、比较与提交，未匹配集仍不写类型                              |
| `web/src/components/detail/bangumi-sync/PreviewStep.vue`                                                                                     | 集类型 chip 文案/样式按归一化值比较，支持 OVA / OAD / 自定义                                                                                                                                           | 变更原因与静态标记正确显示                                                  |
| `web/src/components/detail/DetailSeason.vue`                                                                                                 | 集类型标签改为 `el-popover` 选择面板：三个预设、自定义输入（Enter / 设置）、取消设置；主题变量覆盖                                                                                                     | 满足交互与主题适配要求                                                      |
| `web/src/video/components/VideoTitle.vue`                                                                                                    | 标题区标记改用 `episodeKindLabel()`                                                                                                                                                                    | 播放器内显示实际标记                                                        |
| `test/web/episode-kind.test.ts`（新建）、`test/web/bangumi-sync.test.ts`、`test/server/{bangumi-align,bangumi-prompts,bangumi-sync}.test.ts` | 覆盖归一化、自定义提交、平台分桶、规则只认正片、提示词行格式、OVA 预览排序                                                                                                                             | 锁定行为                                                                    |
| `docs/modules/{web/detail-episode-kind,web/bangumi-sync,server/bangumi-sync}.md`、`web/AGENTS.md`                                            | 更新数据模型、交互、排序与提示词契约                                                                                                                                                                   | 与实现同步                                                                  |

## 实现要点

- 归一化顺序：空 / 非字符串 / `main` / `正片` / `unmatched` → `main`；预设值不区分大小写；中文预设文案（`特别篇`）转成预设值；其它折叠空白并截到 20 字。展示时正片返回空串，预设走固定文案，自定义原样展示。
- `collectOfficialEpisodes()` 先按 `(partIndex, sort)` 收集行，再按 `fromMainSubject` 分入正片桶 / 额外桶，最后拼接为统一序列并写 `order = index`；`extraKindOf()` 对 OVA/OAD 返回预设值，对剧场版等返回平台文案（空或非法回落 `special`）。
- `buildSeasonPreview()` 用 `orderByFile` 按文件名反查 `episode.order` 排序，未匹配文件排最后；`alignByRules()` 的正片集号表改为 `Map<number, OfficialEpisode | null>`，重复集号置空避免后一个条目覆盖前一个。
- 提示词只改了固定对齐提示词里与 OVA/特别篇相关的第 3 / 4 条及 `o` 行格式；没有新增模型调用、没有把候选平台塞进匹配提示词。`hint` 的追加规则仍在 `hint` 非空时才拼到 system 末尾。
- 详情页：点击标签打开面板（`kindEditingId` 记录当前集），打开时把自定义文案回填到输入框；点预设 / 设置 / 取消设置都走 `setEpisodeKind()`，先归一化比较，值相同只收起面板不发请求；请求期间由 `kindRef` 禁用控件并降透明度，失败由 `patchField` 回滚。
- 预览 `unmatched` 集仍只提交标题、不提交 `kind`，因此不会覆盖用户手改的标记；`diffPreview()` 比较类型时也归一化，避免大小写差异被当成变更。

## 行为变化与兼容性

- 旧 `.video.json` 与 DTO 里的 `main` / `special` 完全兼容；未知/非法值读取时归为 `main`。
- 接口 `PUT /data/episode/:id/kind` 现在接受任意合法短文案（≤20 字），Bangumi apply 的 `kind` 同样放宽；空值与 `unmatched` 仍被拒绝。
- 季级预览中，OVA / 剧场版等独立条目的剧集顺序从「按 `sort` 可能与正片混排」变为「统一排在所有正片之后」，且 `missing` 只统计正片。
- `ALIGN_SYSTEM` 第 3 / 4 条对所有对齐请求生效（不只是填写了 `hint` 的请求），这是针对已确认的 OVA 串位问题的修复；`MATCH_SYSTEM` 与带 `hint` 的追加规则机制不变。

## 验证

- `pnpm exec vitest run test/web/episode-kind.test.ts test/web/bangumi-sync.test.ts test/web/season-bangumi-sync.test.ts test/web/bangumi-image-pick.test.ts test/server/bangumi-align.test.ts test/server/bangumi-prompts.test.ts test/server/bangumi-sync.test.ts test/server/bangumi-merged-episodes.test.ts test/server/episode-fields.test.ts test/server/episode-slots.test.ts`
- `pnpm --filter web type-check`
- `pnpm --filter web exec vite build`（含选择面板样式与 `DetailSeason.vue` 补齐 `text` mixin 引用后的 SCSS 编译）
- `pnpm exec tsc --noEmit -p server/tsconfig.json`（仅依赖 `node_modules` 自带报错，项目文件无错误）
- `node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs`
- 未做浏览器手工验证：详情页面板主题配色、播放器标题标记与同步预览 OVA 排序的界面观感待实际操作确认。

## 关联文档

- `docs/modules/web/detail-episode-kind.md`
- `docs/modules/web/bangumi-sync.md`
- `docs/modules/server/bangumi-sync.md`
- `web/AGENTS.md`
