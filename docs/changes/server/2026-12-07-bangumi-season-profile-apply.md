# 同步 apply 支持季资料与条目归属，preview 每季返回 profile

## 背景

设计 `02` 第三节要求同步确认页分三步，第 2 步逐节点确认「资料」并把有绑定条目的季设为独立条目（`asEntry: true`）。服务端此前只实现了第 3 步需要的字段：

- `PreviewSeason` 只有 `title` 与集列表，没有季级 `description / date / status / types`；
- `ApplyInput.seasons` 只接受 `title / order / episodes`，`applyChangeSet()` 也不写 `asEntry` / `subjectIds`。

结果：前端即使想做「资料」步骤也拿不到数据，季永远无法在同步流程里独立成卡。设计 `01` 2.3 的「有数据（绑定条目）即可独立」这条链路整条断掉。

## 改动

- `server/src/integrations/bangumi/sync.ts`
    - 新增 `PreviewSeasonProfile`，`PreviewSeason.profile` 由该季**首个条目**的详情推导：`name_cn || name`、`stripSummary(summary)`、`parseDate(date)`、`deriveStatus(该季全部官方集)`、类型标签（按条目缓存，失败只留空并附告警，不阻断预览）。
    - `ApplyInput.seasons` 增加 `description / date / status / types / subjectIds / asEntry / hostSeasonId`；`ApplyResult.seasons` 增加 `profile`（写入字段名）与 `entry`（是否改归属）。
    - 校验提前到写入之前：状态只接受 0 或可写值；类型必须在 `seriesTypes`；`asEntry === false` 且给了 `hostSeasonId` 时，目标必须存在、同系列、非自身、本身已独立。**先全部校验再写**，避免「资料改了、归属没改」的半套状态。
    - 写入顺序：`updateTitle()` / `updateProfile()`（简介、日期、状态、类型、绑定）→ `updateEntry()`。`updateProfile()` 复用现有归一化（trim、类型去重、`subjectIds` 只留正整数），不另写一套。
- `server/src/schema/bangumi-sync.ts`：季项补对应字段与范围校验（`subjectIds` 上限 3，与 preview 的每季条目数一致）。
- `test/server/bangumi-merge-scope.test.ts`：新增「季资料与独立一次提交」「清空简介/状态」「并入目标非法时整次拒绝且资料不写」「并入目标必须同系列且已独立」四组用例；假季补 `updateProfile` / `updateEntry` / `asEntry` / `getSeries`。

## 验证

- `pnpm exec vitest run test/server/bangumi-merge-scope.test.ts`：9 例通过。
- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- 真库联调见同批前端记录（`web/2026-12-07-bangumi-sync-three-steps.md`）。

## 备注

`asEntry` 只接受布尔值，缺省表示「不动归属」。没有绑定条目的季不会进入 `preview`（`runPreview()` 仍按 `matching` 过滤），因此第 2 步出现的每一季都可以独立；未绑定季的「并入」选择器属于前端第 1 步，不在本端点范围。
