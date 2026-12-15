# 特别篇 / OVA 预览排序与集类型修正

- 日期：2026-12-15
- 模块：server
- 类型：修复
- 涉及模块：server

## 背景

用户把 OVA 与正片放进同一季并写补充说明要求 AI 对齐时，预览仍把 OVA 文件标成「特别篇」并插在正片中间。原因有三处：

1. `collectOfficialEpisodes()` 把正片条目的 `type=1` 特别篇与正片本篇放在同一桶里按 `sort` 排序；特别篇自成一套从 0/1 起的编号，会与正片第 N 话交错，`order` 落在正片中间。
2. OVA 等独立条目内 `type=1` 的剧集被统一标成 `special`，没有归到条目平台类型。
3. `buildSeasonPreview()` 对所有匹配集都写 `officialSort: episode.sort`，特别篇 / OVA 的 `sort` 被当成集号写回，与正片集号撞车；补充说明要求标记集类型时，模型也没有对应输出字段。

## 目标与取舍

- **统一顺序改为「正片本篇 → 正片特别篇 → 独立条目」**：三桶分别按 `partIndex`、`sort` 排，`order` 连续递增；独立条目内所有集都归条目平台类型，不落回特别篇。
- **只给正片写集数数字**：`buildSeasonPreview()` 仅 `kind === 'main'` 时保留 `officialSort` 与 `episodeNumberEnd`，其余类型为 `null`（`apply` 会清掉旧集号）。
- **AI 可按说明改集类型**：`ALIGN_HINT_RULES` 增加 `kinds` 输出约定（只在使用补充说明时追加）；`parseAlignResult()` 解析并校验 `kinds`，`buildSeasonPreview()` 在 AI 生效时应用，以 `kind !== 'main'` 归入非正片区。
- **不改变归属校验**：`kinds` 不参与 `map` 的双射校验，值归一后忽略 `main` 与未匹配官方集的文件；说明里「不要取集号」被明确为不改归属，仅决定非正片不写数字。
- `ep` 字段仍然完全不用（详见 `docs/modules/server/bangumi-sync.md`）。

## 涉及文件

| 文件                                             | 改动                                                                                              | 原因                                       |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `server/src/integrations/bangumi/align.ts`       | `collectOfficialEpisodes()` 拆出 `specialRows`，统一顺序为正片本篇 → 特别篇 → 独立条目；独立条目内 `type=1` 仍归平台类型 | 特别篇不再按 `sort` 插进正片中间           |
| `server/src/integrations/bangumi/prompts.ts`     | `ALIGN_HINT_RULES` 增加 `kinds` 与「不要取集号」说明；`AlignResult.kinds`；`parseAlignResult()` 解析归一 `kinds` | 补充说明可要求模型标记集类型               |
| `server/src/integrations/bangumi/sync.ts`        | `buildSeasonPreview()` 第 6 参数 `aiKinds`；仅 `main` 写 `officialSort` / `episodeNumberEnd`；非正片按类型归到正片之后 | 非正片不取官方 `sort` 作集号，排序符合预期 |
| `test/server/bangumi-align.test.ts`              | 新增「正片特别篇排在正片之后」「OVA 条目内 `type=1` 仍归平台类型」用例                            | 覆盖分桶与类型规则                         |
| `test/server/bangumi-prompts.test.ts`            | 新增 `kinds` 解析（归一简写、忽略非法值、未知编号告警、空值忽略）用例                            | 覆盖模型输出校验                           |
| `test/server/bangumi-sync.test.ts`               | 新增特别篇不写集号、`aiKinds` 改类型后归非正片区、未应用 AI 时忽略 `aiKinds` 用例                 | 覆盖预览行为                               |
| `docs/modules/server/bangumi-sync.md`            | 同步排序口径、`kinds` 提示词契约与仅 `main` 写集号数字的说明                                     | 文档与实现一致                             |

## 行为变化与兼容性

- `PreviewEpisode.officialSort` 对非 `main` 类型（特别篇 / OVA / OAD / 自定义）改为 `null`，`buildApplyInput()` 会提交 `episodeNumber: null` 清空旧值。
- 已匹配但归到非正片类型的文件排在正片之后，位置由官方统一 `order` 决定，不再使用自身 `sort`。
- 不带 `hint` 时提示词与 payload 逐字不变；`kinds` 仅在 `hint` 非空且模型返回时生效。

## 验证

- `pnpm exec vitest run test/server/bangumi-align.test.ts test/server/bangumi-prompts.test.ts test/server/bangumi-sync.test.ts test/server/bangumi-merged-episodes.test.ts test/server/bangumi-season-scope.test.ts`
- `pnpm exec tsc --noEmit -p server/tsconfig.json`
- `pnpm --filter web type-check`
- `node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs`

## 关联文档

- `docs/modules/server/bangumi-sync.md`（排序基准、确证式对齐、提示词契约）
- `docs/modules/web/bangumi-sync.md`（预览集类型与集号展示）
