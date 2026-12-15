# Bangumi 预览每季都交由模型对齐

- 日期：2026-12-15
- 模块：server
- 类型：修复
- 涉及模块：server / web

## 背景

预览里文件与官方剧集的对应关系此前「规则优先」：`alignByRules()` 能确证就不调模型，只有规则失败、文件数少于正片数或带 `hint` 时才调用模型。结果即使加了补充说明，只要说明写在匹配步骤（`matchHint`）或规则恰好能按文件名数字对上，预览就会继续按文件名自行配对，出现 OVA / 特别篇 / 缺集场景下集数数字错误。

## 目标与取舍

- **每一季预览都交给模型分析**：`runPreview()` 不再用规则分支做前置闸门，只要该季有文件就调用一次模型判定「文件 → 官方集」；模型给出的官方集决定预览里的集号与类型。
- **有效 `map` 以模型为准**：只要模型返回了 `map` 对象就以模型结果为准，含「整季都判无对应」也不再退回规则补配对；模型调用失败或没返回 `map`（`parsed.map.size === 0`）才退回规则，并给出季级告警。
- **告警写到季级**：模型调用失败、解析告警原先只进入 `PreviewResult.warnings`（前端不渲染）；现在并入 `preview.warnings`，预览界面可见。
- **补充说明沿用**：前端 `loadPreview()` 在 `alignHint` 为空时回落到 `matchHint`，匹配阶段写的说明同样随 `preview` 发给模型；`alignHint` 非空时以它为准。
- **死代码清理**：移除 `runPreview()` 中不再需要的 `ruled` / `mainCount` 判断与未使用的 scoped 样式导入；`alignByRules()` 保留为模型失败兜底与缺集提示。

## 涉及文件

| 文件                                                       | 改动                                                                                                   | 原因                                       |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| `server/src/integrations/bangumi/sync.ts`                  | `runPreview()` 每季固定调用 `chatJson(buildAlignMessages(...))`；有效 `map` 才设置 `aiAlign`；`buildSeasonPreview()` 以 `aiAlign.size` 判定 AI 生效；告警并入季级 | 不再按文件名自行配对，改为模型分析后采用   |
| `web/src/components/detail/bangumi-sync/useBangumiSync.ts` | `loadPreview()` 的 hint 取 `alignHint ?? matchHint`                                                    | 匹配阶段的补充说明在预览对齐时继续生效     |
| `test/server/bangumi-preview-ai.test.ts`（新建）           | 覆盖规则本可命中仍走模型、补充说明随请求发出、模型失败退回规则并写季级告警                             | 锁定新编排行为                             |
| `test/server/bangumi-merged-episodes.test.ts`              | 「整季都判无对应」改为尊重模型结果、标记未匹配，不再退回规则                                           | 与新的对齐口径一致                         |
| `test/server/bangumi-sync.test.ts`                         | 新增「AI 映射的官方集号覆盖文件名解析结果」用例                                                        | 锁定集数数字来自模型映射                   |
| `docs/modules/server/bangumi-sync.md`、`docs/modules/web/bangumi-sync.md`、`web/AGENTS.md`、`server/AGENTS.md` | 同步「每季都走模型、规则只兜底」、说明沿用与告警展示口径 | 文档与实现一致 |

## 行为变化与兼容性

- 每次预览都会按季调用模型（不再以规则是否命中决定），请求次数与 token 开销较此前增加；并仍受既有 AI 设置与并发控制。
- 未配置 AI 或模型请求失败时仍能生成预览：退回规则已确证的部分，并在季级 `warnings` 显示原因。
