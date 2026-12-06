# 季资料、条目归属与列表摘要

- 状态：当前实现。写入接口已就绪，界面在后续批次接入。
- 代码入口：`server/data/season.ts`、`server/controller/SeasonController.ts`、`server/src/schema/season-profile.ts`、`shared/season-entry.ts`。
- 相关：`server/AGENTS.md`「Season 与 Episode 扫描」「数据接口边界」、`docs/changes/server/2026-12-06-season-profile-and-entries.md`。

## 字段与存储

季资料**平铺**在 `Season` 配置里（不嵌套 `profile` 子对象），旧配置零迁移：

| 字段           | 配置存储           | 默认值 / 语义                               |
| -------------- | ------------------ | ------------------------------------------- |
| `description`  | 字符串             | 空串 = 未填写                               |
| `date`         | `[year?, month?]`  | 空数组 = 未设置                             |
| `types`        | `number[]`         | 复用 `shared/series-types`                  |
| `status`       | `number`           | 复用可写系列状态，0 = 未设置                |
| `images`       | `{ path, sort }[]` | `.img/` 引用（P1 接入），对外是绝对路径数组 |
| `subjectIds`   | `number[]`         | 有序、首个为主条目；空数组 = 未绑定         |
| `asEntry`      | `boolean`          | 缺省按 `subjectIds` 非空派生                |
| `hostSeasonId` | `string`           | 未独立时并入的季 id；空串 = 并入系列        |
| `seriesId`     | **不落盘**         | DTO-only，由父系列 id 派生                  |

读取层（`resolveSeasonConfig()`）补默认值并做归一化，**不写盘**；只有用户改动字段时才落盘。`images` 里历史单图字符串字段会顺带转成一条记录，但运行时仍只认 `.img/` 引用。

## 独立性判定

- `shared/season-entry.ts` 的 `isSeasonEntry()` 只读 `asEntry`，**不要在调用处按 `subjectIds` 再算一遍**：分叉会出现「前端认为独立、服务端认为不独立」。
- `asEntry` 的缺省派生只发生在读取层一处（`subjectIds` 非空即独立）。写入后不会自动翻转：给季绑定条目不会把已有的 `asEntry=false` 改成 true，避免用户的显式选择被覆盖。
- `normalizeHostSeasonId(target, independentIds, selfId)`：空串、自身、不在独立季集合里的目标一律回落到空串。写入时用它拒绝矛盾状态（400），读取层用它兜底悬空值。

## 接口

| 方法  | 路径                             | 说明                                 |
| ----- | -------------------------------- | ------------------------------------ |
| `PUT` | `/data/season/:seasonId/profile` | 覆盖季资料，字段全部可选，只写传入项 |
| `PUT` | `/data/season/:seasonId/entry`   | 设置 `asEntry` / `hostSeasonId`      |

- 两者都返回**完整季 DTO**，调用方整体替换本地字段；并发编辑采用最后写入生效（与系列字段端点一致），不做乐观锁。
- `profile` 的 `date: null` 表示清除；`title` 空串回落季目录名；`subjectIds` 由数据层再归一化一次。
- `entry` 的 `asEntry=true` 会忽略并清空 `hostSeasonId`（不报错）；`asEntry=false` 且目标非「同系列、非自身、本身独立」时 400。
- 参数模式在 `server/src/schema/season-profile.ts`；写入流程统一走 `SeasonController.commitSeason()`（取实体 → 写入 → `waitDataSave()` → 日志）。
- 图集不在这两个端点里：`PUT /season/:seasonId/images` 是独立入口（P1），避免两条写路径、两套校验。

## 列表摘要（`seasonEntries`）

`GET /data/series` 返回 `SeriesIndexItem`：系列摘要 + `seasonEntries`。

- 每项只带 `id / sort / title / description / date / types / status / subjectIds / asEntry / hostSeasonId / seriesId / seriesTitle / cover / imageCount`，不含 episodes、不展开图集。
- **字段名不是 `seasons`**：详情 DTO 的 `seasons` 是完整季（含 episodes）。同名会让「顺手拿来构造 Season 实例」变成静默 bug；前端 `Series.seasonEntries` 与 `Series.seasons` 也分开保存。
- 列表体积：每季约 150 字节，300 系列 × 3 季约 135KB（gzip 后远小于此）。达到数千系列再考虑 `?withSeasonEntries=0`，不在本轮。

## 验证

- `pnpm exec vitest run server/test/video.test.ts test/shared/season-entry.test.ts`
- 用例覆盖：空标题回落、日期写入/清除、`subjectIds` 去重、`asEntry` 不自动翻转、独立时清空挂靠、并入非独立季被拒、列表摘要字段集合与「无 episodes」。
