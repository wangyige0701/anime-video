# 重新整理并压缩 Bangumi AI 提示词

- 日期：2026-12-15
- 模块：server
- 类型：优化
- 涉及模块：server

## 背景

Bangumi 同步的三处模型调用（季映射、标签归类、集对齐）此前把同一份输出 JSON 示例在 system 与 user 消息里各写一遍；提示词正文也包含较多重复表述（输入字段的分项说明、冗长的角色开场与口语化连接词）。预览现在每季都会调用一次对齐模型（见 `2026-12-15-bangumi-preview-always-ai-align`），system 随每次调用重复计费，重复指令与冗余措辞直接放大 token 开销。

## 目标与取舍

- **语义与功能不变**：保留三套提示词的输入字段顺序与取值范围、针对特别篇 / OVA / 合并集的全部规则与兜底要求，以及 JSON 输出键名；`parse*Result()`、payload 结构与调用方零改动。
- **输出协议只写一次**：`JSON_ONLY` 只拼在 system 末尾，user 消息只保留 `JSON.stringify(payload)`，不再重复「只输出 ...」；模型仍收到完整输出示例。
- **正文压缩**：三套 system 与两段 hint 规则改写为短句 + 符号（`1..N`、`≤3`、`≤80`、`→`、`≈`）的条目；输入字段说明合并为一行紧凑记号，不删字段、不改含义。
- **不把说明规则写进固定提示词**：`MATCH_HINT_RULES` / `ALIGN_HINT_RULES` 仍只在 `hint` 非空时追加到 system 末尾；固定提示词不含 `补充说明` 与 `kinds`。
- **模块整理**：`buildAlignMessages()` 移到 `buildMatchMessages()` 旁边，两个输入构造器集中在一处；`JSON_ONLY` 提取为共用常量；其余校验与导出签名不变。

## 涉及文件

| 文件                                                 | 改动                                                                                                                   | 原因                         |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `server/src/integrations/bangumi/prompts.ts`         | 重写 `MATCH_SYSTEM` / `ALIGN_SYSTEM` 与两段 hint 规则；`JSON_ONLY` 统一输出协议；`buildAlignMessages()` 上移；user 改为纯 JSON | 减少重复指令与冗余措辞       |
| `server/src/integrations/bangumi/tags.ts`            | 重写 `TAG_SYSTEM`；`buildTagMessages()` 的 user 改为纯 JSON                                                              | 标签提示词同一套结构         |
| `test/server/bangumi-prompts.test.ts`                | 直接解析 user JSON；断言 system 只含一份「只输出JSON」；补充关键规则与字段保留断言                                      | 锁定新结构，防止再次重复指令 |
| `test/server/bangumi-tags.test.ts`                   | 直接解析 user JSON 并断言 system 只写一次输出协议                                                                        | 同上                         |
| `docs/modules/server/bangumi-sync.md`                | 更新「不带说明时不追加规则」与三套提示词紧凑结构契约                                                                   | 文档与实现一致               |

## 压缩幅度

只统计固定 system 与 user 输出指令（不含 `hint` 正文与 payload 数据，单位：字符）：

| 提示词                                                 | 改前 | 改后 | 降幅   |
| ------------------------------------------------------ | ---- | ---- | ------ |
| 季映射（`MATCH_SYSTEM` + 旧 user 末尾指令）             | 574  | 408  | -28.9% |
| 集对齐（`ALIGN_SYSTEM` + 旧 user 末尾指令）             | 900  | 665  | -26.1% |
| 标签归类（`TAG_SYSTEM` + 旧 user 末尾指令）             | 387  | 274  | -29.2% |
| 季映射 + `MATCH_HINT_RULES` 附加规则                    | 734  | 516  | -29.7% |
| 集对齐 + `ALIGN_HINT_RULES` 附加规则                    | 1248 | 906  | -27.4% |

## 行为变化与兼容性

- 请求消息形状不变（system + user 两条）；user 去掉末尾输出说明，system 仍给出完整 JSON 示例。
- 输出字段、payload 字段与顺序、`parseMatchResult` / `parseAlignResult` / `parseTagResult` 的校验与告警行为均未改动。
- 不带 `hint` 时 system 仍为固定常量本身；带 `hint` 时仍是固定 system 前缀 + 附加规则 + 用户说明正文，`kinds` 只在带说明的提示词中出现。

## 验证

- `pnpm exec oxfmt server/src/integrations/bangumi/prompts.ts server/src/integrations/bangumi/tags.ts test/server/bangumi-prompts.test.ts test/server/bangumi-tags.test.ts`：完成。
- `pnpm exec tsc -p server/tsconfig.json --noEmit --skipLibCheck`：通过（不加 `--skipLibCheck` 会报 `node_modules` 内既有类型错误，与本次改动无关）。
- `pnpm exec vitest run test/server/bangumi-prompts.test.ts test/server/bangumi-tags.test.ts test/server/bangumi-preview-ai.test.ts test/server/bangumi-merged-episodes.test.ts`：4 文件 42 例通过。
- `pnpm exec vitest run test/server/bangumi-align.test.ts test/server/bangumi-sync.test.ts test/server/bangumi-prompt-candidates.test.ts test/server/bangumi-search-pages.test.ts test/server/bangumi-subject-requests.test.ts test/server/bangumi-season-scope.test.ts`：6 文件 120 例通过。
- `node scripts/check-undefined.mjs` 通过；`git diff --check -- server test docs` 通过。

## 关联文档

- `docs/modules/server/bangumi-sync.md`（提示词契约）
- `docs/changes/server/2026-12-15-bangumi-preview-always-ai-align.md`
