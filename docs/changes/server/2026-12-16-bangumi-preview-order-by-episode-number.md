# 预览排序改为优先有集数（按集数升序），无集数特别篇依次排后

- 日期：2026-12-16
- 模块：server
- 类型：修复
- 涉及模块：server

## 背景

补充说明明确写了「第二季的序章集数设置为0，排序在第一位」，模型也已把序章对应到官方「序章」特别篇（`type=1, sort=0`）并返回 `numbers: {"f…": 0}`，但预览里序章仍排在正片之后。

原因不在模型：`ALIGN_HINT_RULES` 禁止模型改变播放顺序，对齐输出也没有顺序字段；`buildSeasonPreview()` 的排序固定为「非 `main` 一律排在 `main` 正片之后，再按官方 `order`（正片本篇 → 正片特别篇 → 独立条目）」。序章属于官方特别篇，`numbers: 0` 只写到 `officialSort`（集号数字），不参与排序，所以只能排在最后。

## 目标与取舍

- **排序主键改为有效集数 `officialSort`**：有集数的在前并按集数升序；相同集数按官方 `order` 保序（split cour 或重复指定时不抖动）。
- **无集数的排后依次排列**：没有 `officialSort` 的（特别篇、OVA / 剧场版等独立条目）按官方 `OfficialEpisode.order` 依次排——正片特别篇在前、独立条目在后；未匹配的文件没有 `order`，排在最后并保持文件名顺序。
- 有效集数沿用既有口径：默认仅正片写官方 `sort`；补充说明经模型 `numbers` 指定的数字（含 `0`、小数）也作为有效集数，因此「序章标为第 0 集」会自然排到正片第 1 话之前；未指定集数的特别篇仍然没有集数，继续排后。
- 提示词 `ALIGN_HINT_RULES` 同步去掉「不得改变播放顺序（由本地文件名决定）」的旧描述，改为说明顺序由服务端按有效集数排列、不由模型回传；`numbers` 说明补充其决定排序位置。固定提示词 `ALIGN_SYSTEM` 不变（`hint` 为空时提示词逐字不变）。
- 未改 `apply` 与数据层：写入的 `order` 仍取自预览顺序；`position` 随新排序重算。

## 涉及文件

| 文件                                               | 改动                                                                                                 | 原因                               |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `server/src/integrations/bangumi/sync.ts`          | `buildSeasonPreview()` 的 `episodes.sort` 改为先按 `officialSort` 是否为空分组、有集数按集数升序，无集数按官方 `order` 依次排，同集数按 `order` 保序 | 让有效集数决定预览顺序             |
| `server/src/integrations/bangumi/prompts.ts`       | `ALIGN_HINT_RULES` 更新顺序说明，补充 `numbers` 决定排序位置                                         | 提示词与排序实现一致               |
| `test/server/bangumi-sync.test.ts`                 | 序章 `numbers: 0` 断言改为排第 1；新增「有集数按集数排前、无集数特别篇 / OVA / 未匹配依次排后」用例   | 覆盖新排序                         |
| `test/server/bangumi-preview-ai.test.ts`           | `runPreview()` 序章用例预期顺序改为 `00.mp4` 在最前                                                  | 端到端覆盖                         |
| `docs/modules/server/bangumi-sync.md`、`server/AGENTS.md`、`docs/modules/web/bangumi-sync.md` | 同步排序口径与提示词契约                                                   | 文档与实现一致                     |

## 行为变化与兼容性

- 已指定有效集数（`numbers`）的非正片文件：预览位置由末尾移到对应集数位置（如第 0 集排最前）；未指定集数的特别篇 / OVA 顺序不变（仍按官方 `order` 排在有集数文件之后）。
- 同一季中多个文件被指定同一集数时，按官方 `order` 保序，不依赖输入顺序。
- 未匹配文件仍排末尾，即使以前写过集号也不会插回正片中间。

## 验证

- `pnpm exec vitest run test/server/bangumi-sync.test.ts test/server/bangumi-preview-ai.test.ts test/server/bangumi-prompts.test.ts test/server/bangumi-merged-episodes.test.ts test/server/bangumi-align.test.ts test/server/bangumi-request-cache.test.ts`：6 个文件 111 个用例通过。
- `pnpm --filter server exec tsc -p tsconfig.build.json --noEmit --skipLibCheck`
- `node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs`、`git diff --check`
- 全量测试：165 个文件中 163 个通过；`server/test/video.test.ts` 为历史遗留 DTO 断言失败（缺 `episodeNumberEnd`），`test/server/ensure-certificates.test.ts` 为并发偶发（单跑 3 个用例通过），均与本次改动无关。

## 关联文档

- `docs/modules/server/bangumi-sync.md`（排序基准、集号口径、提示词契约）
- `docs/modules/web/bangumi-sync.md`（预览顺序与重排提交）
