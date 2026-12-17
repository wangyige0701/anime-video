# 压缩 Bangumi 季匹配提示词的新增匹配规则

- 日期：2026-12-17
- 模块：server
- 类型：优化
- 涉及模块：server

## 背景与核验

复核上一轮 `4844f54`（季匹配改为标题对应优先、文件数仅作辅助）及完整提示词链路（`runMatch()` → `buildMatchMessages()` → `chatJson()` → `extractJsonObject()` → `parseMatchResult()`）：

- `buildMatchMessages()` 的 `series / seasons / candidates` 列序与提示词输入说明一致，`parseMatchResult()` 仍只校验 `alias / order / subjectIds(≤3) / notes`，新规则与解析契约一致，未发现逻辑缺口，`parseMatchResult()` 与调用方无需改动。
- 上一轮新增的规则段（`MATCH_SYSTEM` 中 `subjectIds` 后的 4 条）把同一含义拆成多句重复表述（标题对应优先级、文件数辅助、分割放送/共用前缀、留空条件），确实存在压缩空间。
- `ALIGN_SYSTEM`、`TAG_SYSTEM` 与 `MATCH_HINT_RULES` / `ALIGN_HINT_RULES` 此前已压缩且本次无需改动，保持不变。

## 修改

只压缩 `MATCH_SYSTEM` 中上一轮新增/改写的规则段；`order`、`subjectIds`、输入说明与输出 JSON 示例逐字保留：

- 4 条规则合并为 3 条：
  1. 优先级项内消解重复：`文件数仅辅助` 的说明（本地可能缺集/未播完/只收部分、`fileCount` 明显小于 `eps` 属正常、话数差只用于候选间择一、`eps=0` 未定/未知不比较）不再在两条规则中各写一遍；`不得仅因话数差大判不匹配` 与 `存在明确标题对应必须给出 id` 等关键句保留。
  2. 「同名候选优先正传本篇、排除迷你/短片/Q版/总集篇/剧场版等派生条目」与「不同季共用前缀按『第2部分』等区分」合并为一条。
  3. 删除与既有 `subjectIds` 规则重复的「分割放送各部分按播出顺序全列」表述（`subjectIds` 行已写「按播出顺序……分割放送多部分全列（≤3）」）。
- 语义无损：标题语义对应（忽略标点/间隔号/空格/全半角）、目录名季序、首播日先后、文件数辅助口径、同名派生排除、共用前缀区分、留空条件、`notes` 说明不确定全部保留；JSON 契约与校验不变。

## 压缩幅度

字符为运行时 `MATCH_SYSTEM` 长度；`prompt_tokens` 为真实模型（`deepseek-flash`）在 system + user `"{}"`、`max_tokens=1` 同口径下的 `usage.prompt_tokens`：

| 指标 | 修改前 `4844f54~1` | 上一轮 `4844f54`（压缩前） | 本次压缩后 | 相对上一轮 |
| --- | --- | --- | --- | --- |
| `MATCH_SYSTEM` 字符 | 412 | 694 | 613 | -11.7% |
| 其中 `规则：` 段字符 | 192 | 474 | 393 | -17.1% |
| 其中上一轮新增规则段（`subjectIds` 后）字符 | 88 | 370 | 289 | -21.9% |
| `prompt_tokens` | 230 | 411 | 367 | -10.7% |

## 验证

- 全量 `pnpm exec vitest run`：166 个文件 / 1591 条用例通过。
- 真实模型复跑 5 类季匹配场景（正常多季/分割放送、`乱世千金` 11 文件对 25 话、同名迷你派生条目、剧场版、标题未写「剧场版」前缀的剧场版）各 2 次，输出与压缩前一致（分别稳定返回预期 `subjectIds`，无解析告警）。
- `pnpm exec tsc --noEmit -p server/tsconfig.json`（无服务端相关报错）、`node scripts/check-undefined.mjs`、`git diff --check` 通过。

## 关联文档

- `docs/modules/server/bangumi-sync.md`（提示词与匹配口径，语义未变无需改动）
- `docs/changes/server/2026-12-17-bangumi-match-title-priority.md`（上一轮修改记录）
