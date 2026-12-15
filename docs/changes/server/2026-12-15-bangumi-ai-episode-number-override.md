# 补充说明显式指定集数数字（余数 0 不生效修复）

- 日期：2026-12-15
- 模块：server / web
- 类型：修复
- 涉及模块：server、web

## 背景

用户在补充说明里写「第一季序章集数标为第0集，ova1、2对应特别篇1、2，类型标为ova」，模型已把 `00.mp4` 对应到官方特别篇「序章」（`sort = 0`），但预览里序章仍没有集数数字，更没有 `未设置 → 0` 的变化项。

根因不在模型没理解说明，而是输出契约缺了一条通道：对齐输出只有 `map` / `titles` / `kinds`，没有「显式指定集数」的字段；而 `buildSeasonPreview()` 对所有非 `main` 类型（特别篇 / OVA / OAD）一律写 `officialSort: null`，连模型映射到的 `sort = 0` 也被丢弃。于是无论说明怎么写，非正片文件都不可能写入指定集数。

## 目标与取舍

- **给对齐输出增加 `numbers`**（仅 `hint` 非空时由 `ALIGN_HINT_RULES` 约定）：说明明确要求指定某文件的集数数字时，模型返回 `numbers: {"f1":0}`，键为输入文件编号、值为非负数字（含 `0` 与小数）；仅描述对应关系（「对应特别篇1、2」）不算指定集数，未明确要求时不输出，也不影响 `map` 归属判定。固定提示词 `ALIGN_SYSTEM` 不含 `numbers`，不带说明时逐字不变。
- **解析层校验**：`parseAlignResult()` 只采纳指向输入文件、值为非负有限数字且已对应到官方集的文件；未知编号与非法值写入告警并忽略，未匹配官方集的文件静默忽略（不写集号）；`AlignResult.numbers` 为 `Map<string, number>`。
- **预览层覆盖**：`buildSeasonPreview()` 仅在 AI 生效时应用 `aiNumbers`，覆盖默认「仅 `main` 写官方 `sort`」的口径；未指定时非正片仍为 `null`（保持此前不取非正片 `sort` 的修复）。显式指定集号的合并集不按官方 `sort` 推断结束集号。
- **`0` 的展示与提交**：详情页集号判断从真值判断改为 `isUndefined()`，`0` 不再被当作「未设置」套用序号样式；前端 diff 与提交按有效集号处理 `episodeNumber: 0`（不被当作清空）。
- 未改 `apply` 与数据层：`episodeNumber` 字段本就接受 `0`（`min(0)`），数据层写入、排序插入与区间清理已兼容。

## 涉及文件

| 文件                                                   | 改动                                                                                                     | 原因                                     |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `server/src/integrations/bangumi/prompts.ts`           | `ALIGN_HINT_RULES` 增加 `numbers` 约定；`AlignResult.numbers`；`parseAlignResult()` 解析校验 `numbers`     | 给补充说明显式指定集数提供模型输出通道   |
| `server/src/integrations/bangumi/sync.ts`              | `buildSeasonPreview()` 第 7 参数 `aiNumbers` 覆盖默认集号；`runPreview()` 透传 `parsed.numbers`          | 让模型指定的 `0` 等数字进入预览           |
| `web/src/components/detail/DetailSeason.vue`           | 行首集号样式判断 `!episodeNumber` → `isUndefined(episodeNumber)`                                         | `0` 是有效集号，不应按未设置序号样式显示 |
| `test/server/bangumi-prompts.test.ts`                  | 新增 `numbers` 解析（含 0 / 小数 / 非法值告警 / 未匹配忽略）与提示词含 `numbers` 断言                     | 覆盖输出校验                             |
| `test/server/bangumi-sync.test.ts`                     | 新增非正片默认空、经 `aiNumbers` 显式写 0 的用例                                                         | 覆盖预览口径                             |
| `test/server/bangumi-preview-ai.test.ts`               | 新增经 `runPreview()` 从模型 `numbers` 到预览集号 0 的端到端用例                                          | 覆盖编排透传                             |
| `test/web/bangumi-sync.test.ts`                        | 新增第 0 集按有效集号提交与 diff 的用例                                                                  | 锁定前端 0 值语义                        |
| `docs/modules/server/bangumi-sync.md`、`server/AGENTS.md`、`docs/modules/web/bangumi-sync.md`、`web/AGENTS.md` | 同步 `numbers` 契约、非正片例外与 `0` 的有效性口径                                                       | 文档与实现一致                           |

## 行为变化与兼容性

- 预览的非正片文件默认行为不变（仍不写官方 `sort`）；只有补充说明明确要求且模型返回 `numbers` 时才覆盖为指定数字。
- `AlignResult` 新增 `numbers` 字段（空 Map），`buildSeasonPreview()` 第 7 参数可选，旧调用不受影响。
- 不带 `hint` 时提示词与 payload 仍逐字不变；`numbers` 仅在 `hint` 非空且模型返回时生效。

## 验证

- `pnpm exec vitest run test/server/bangumi-prompts.test.ts test/server/bangumi-sync.test.ts test/server/bangumi-preview-ai.test.ts test/server/bangumi-align.test.ts test/server/bangumi-merged-episodes.test.ts test/web/bangumi-sync.test.ts`
- `pnpm exec tsc -p server/tsconfig.json --noEmit --skipLibCheck`
- `pnpm --filter web type-check`
- `node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs`、`git diff --check`

## 关联文档

- `docs/modules/server/bangumi-sync.md`（排序基准、集号口径、提示词契约）
- `docs/modules/web/bangumi-sync.md`（预览集号与提交）
