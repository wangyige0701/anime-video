# 季资料、条目归属与列表摘要

- 状态：当前实现。写入接口已就绪，界面在后续批次接入。
- 代码入口：`server/data/season.ts`、`server/controller/SeasonController.ts`、`server/src/schema/season-profile.ts`、`shared/season-entry.ts`。
- 相关：`server/AGENTS.md`「Season 与 Episode 扫描」「数据接口边界」、`docs/changes/server/2026-12-06-season-profile-and-entries.md`。

## 字段与存储

季资料**平铺**在 `Season` 配置里（不嵌套 `profile` 子对象），旧配置零迁移：

| 字段          | 配置存储          | 默认值 / 语义                |
| ------------- | ----------------- | ---------------------------- |
| `description` | 字符串            | 空串 = 未填写                |
| `date`        | `[year?, month?]` | 空数组 = 未设置              |
| `types`       | `number[]`        | 复用 `shared/series-types`   |
| `status`      | `number`          | 复用可写系列状态，0 = 未设置 |

写入接受可写状态（2/3/4）与 `0`：`status: 0` 表示**清除状态**（回到「未设置」，不写字段值以外的任何东西），与系列侧 `DELETE /series/:id/status` 同一语义。季资料是聚合补丁端点，不额外开 DELETE 子路由；筛选哨兵 `1`（全部）仍然拒绝。
| `images` | `{ path, sort }[]` | `.img/` 引用（P1 接入），对外是绝对路径数组 |
| `subjectIds` | `number[]` | 有序、首个为主条目；空数组 = 未绑定 |
| `asEntry` | `boolean` | 缺省按 `subjectIds` 非空派生 |
| `hostSeasonId` | `string` | 未独立时并入的季 id；空串 = 并入系列 |
| `seriesId` | **不落盘** | DTO-only，由父系列 id 派生 |

读取层（`resolveSeasonConfig()`）补默认值并做归一化，**不写盘**；只有用户改动字段时才落盘。`images` 里历史单图字符串字段会顺带转成一条记录，但运行时仍只认 `.img/` 引用。

## 独立性判定

- `shared/season-entry.ts` 的 `isSeasonEntry()` 只读 `asEntry`，**不要在调用处按 `subjectIds` 再算一遍**：分叉会出现「前端认为独立、服务端认为不独立」。
- `asEntry` 的缺省派生只发生在读取层一处（`subjectIds` 非空即独立）。写入后不会自动翻转：给季绑定条目不会把已有的 `asEntry=false` 改成 true，避免用户的显式选择被覆盖。
- `normalizeHostSeasonId(target, independentIds, selfId)`：空串、自身、不在独立季集合里的目标一律回落到空串。写入时用它拒绝矛盾状态（400），读取层用它兜底悬空值。

## 接口

| 方法  | 路径                                 | 说明                                                           |
| ----- | ------------------------------------ | -------------------------------------------------------------- |
| `PUT` | `/data/season/:seasonId/profile`     | 覆盖季资料，字段全部可选，只写传入项                           |
| `PUT` | `/data/season/:seasonId/entry`       | 设置 `asEntry` / `hostSeasonId`                                |
| `PUT` | `/data/series/:seriesId/main-season` | 切换主季；返回投影后的系列摘要（空 `seasonId` 被 schema 拒绝） |

- 两者都返回**完整季 DTO**，调用方整体替换本地字段；并发编辑采用最后写入生效（与系列字段端点一致），不做乐观锁。
- `profile` 的 `date: null` 表示清除；`title` 空串回落季目录名；`subjectIds` 由数据层再归一化一次。
- `entry` 的 `asEntry=true` 会忽略并清空 `hostSeasonId`（不报错）；`asEntry=false` 且目标非「同系列、非自身、本身独立」时 400。
- 参数模式在 `server/src/schema/season-profile.ts`；写入流程统一走 `SeasonController.commitSeason()`（取实体 → 写入 → `waitDataSave()` → 日志）。
- 图集不在这两个端点里：`PUT /season/:seasonId/images` 是独立入口（P1），避免两条写路径、两套校验。
- 系列侧五个单字段端点（`title` / `description` / `date` / `status` / `types`）：
  **标题永远写系列自身**（与季标题互相独立）；其余四个在有主季时**内部转发到主季**，
  没有主季时写系列自身字段。前端因此不需要区分「有没有主季」，只要把「该编辑谁」表达成
  一个 `EditableProfile` 就够了（见 `docs/modules/web/detail-*` 与 `web/src/utils/seasonProfile.ts`）。

## 主季与系列投影

系列自己的**简介 / 日期 / 类型 / 状态**只是默认值，实际展示的是「主季」（`Series.mainSeasonId`）的投影。
**标题不在这张表里**：系列标题与季标题互相独立，详情页、首页卡片、导航一律用系列自己的标题，
编辑也只写系列自身——把主季改成第二季不会让页头标题变成「XX 第二季」。
代码在 `server/data/main-season.ts`（纯函数）与 `server/data/series.ts` 的 `readers`。

| 规则           | 说明                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------ |
| 只存指针       | 配置里系列的四个字段**永远不被同步或切换改写**，因此删掉主季后系列自动回到原值，不需要备份 |
| 逐字段判定     | 主季某字段「没设置」时保留系列默认值，空值不覆盖                                           |
| 标题独立       | 标题不参与投影：季标题等于目录名还是等于系列名都无所谓，永远不覆盖系列标题                 |
| 日期/类型/状态 | 年月都有才生效；类型空数组不生效；状态 `0` 是哨兵不生效                                    |
| 无智能补位     | 指针悬空（季目录被删）就回落系列自身字段，不自动改指到别的季                               |
| 来源可跨系列   | 指针指向合并成员的季时，四项资料从该成员的配置解析，标题与归属仍属于各自系列               |

以上「算不算设置过」的判定导出为 `hasSeasonProfile()`（`shared/season-profile.ts`，**只含四项**），
前端主季切换器用它筛候选：能进列表的季，切完页头一定会有变化；只有标题的季不算候选。

**写入分流**（`SeriesController.profileTarget()`）：除标题外的四项，有主季 → 写主季
（`season.updateProfile()`）；没有主季 → 写系列自身字段。标题不走这条分流，
`updateSeriesTitle()` 一律写系列自身。所以不存在「一份资料写两处」。

**缓存失效只有一处**：季的字段写入都收敛在基类 `Entity.write()` / `mutate()`，`Season` 覆写这两个方法
后通知父系列 `invalidateProfile()`（只丢四个投影字段的缓存，不整块 `invalidate()` —— 那会重建季关系）。

**主季的建立与约束**：

- **同步确认页可以显式选择主季**（`apply` 的 `series.mainSeasonId`）：候选是本次同步涉及的季，
  只有一个时默认选中；显式选择优先于下面的自动规则，写入放在季资料之后。
  没传时才按老规则：同步（`applyChangeSet`）与新建（`createSeries` / `createSeason`）在系列还没有主季时，
  把第一个绑上条目的季设为它；
- 主季**禁止解绑**：同步提交空 `subjectIds` 且该季是主季 → 400，唯一出口是删除该季目录；
- **主季可以指向合并成员系列的季**：合并只是展示聚合，成员系列是独立目录，
  所以归属判断沿 `mergedIds` 走一层（`Series.ownsSeason()`）。投影按同样顺序解析
  （`Series.resolveMainSeasonSource()`：先本系列，再成员），资料写入仍落在那一季自己的文件里
  （`Series.getMainSeason()` 返回成员系列下的季实例，`profileTarget()` 照常调 `updateProfile()`）；
- **跨系列的缓存失效**：`Season.write()` 只能通知自己的父系列，而主系列在另一个对象上，
  靠 `main-season-hold.ts` 的登记表反查（`setMainSeason()` / `getMainSeason()` 登记，
  `Season.write() / mutate()` 通知，删系列缓存时撤销）。没有这张表，编辑成员季的资料后
  合并页的页头会一直停在旧值；
- **合并成员变动也要失效**：`addMergedIds()` / `updateMergedIds()`（合并、脱离、扫描规范化）
  都调 `invalidateProfile()` —— 指针可能正好指向新加入的成员季，也可能指向一个刚被移除的成员季
  （那之后投影必须立刻回落到系列自身字段）。`Series.invalidate()`（整块重派生）同样清资料源缓存；
- `Series.setMainSeason()` 只校验「属于本系列或它的合并成员」；「候选季必须**有资料可投影**」是
  `PUT /data/series/:seriesId/main-season` 的产品约束——判据 `hasSeasonProfile()` 与投影
  共用同一份（`shared/season-profile.ts`），只看简介/日期/类型/状态，**标题不算资料**
  （标题不参与投影，只有标题的季切过去页头不会变），也不要求季已绑定 Bangumi：
  季资料可以是同步来的，也可以是用户手填的，绑定只决定「能不能再同步」。
  早先的口径是「候选必须已绑定条目」，而全库没有一季有绑定，切换器因此在任何页面都不渲染。

**零迁移**：老配置没有 `mainSeasonId` → 读自身默认值，显示与改造前逐字一致。

## 列表摘要（`seasonEntries`）

`GET /data/series` 返回 `SeriesIndexItem`：系列摘要 + `seasonEntries`。

- 每项只带 `id / sort / title / description / date / types / status / subjectIds / asEntry / hostSeasonId / seriesId / seriesTitle / cover / imageCount`，不含 episodes、不展开图集。
- **字段名不是 `seasons`**：详情 DTO 的 `seasons` 是完整季（含 episodes）。同名会让「顺手拿来构造 Season 实例」变成静默 bug；前端 `Series.seasonEntries` 与 `Series.seasons` 也分开保存。
- 列表体积：每季约 150 字节，300 系列 × 3 季约 135KB（gzip 后远小于此）。达到数千系列再考虑 `?withSeasonEntries=0`，不在本轮。

## 验证

- `pnpm exec vitest run server/test/video.test.ts test/shared/season-entry.test.ts`
- 用例覆盖：空标题回落、日期写入/清除、`subjectIds` 去重、`asEntry` 不自动翻转、独立时清空挂靠、并入非独立季被拒、列表摘要字段集合与「无 episodes」。
