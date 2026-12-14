# 两天内提交复查：文档口径与跨端边界的修正

- 日期：2026-12-14
- 模块：web / server / shared
- 类型：修复

## 复查范围

12-13 到 12-14 的 40 个提交（`1248f9d` → `8c8ca48`），逐个核对了代码、测试、`web/AGENTS.md`、`server/AGENTS.md`、`docs/modules/**` 与 `docs/changes/**`。复查手段：`pnpm --filter web type-check`、`tsc -p server/tsconfig.build.json`、`vitest run test/server`（67 文件 / 648 例）、`vitest run server/test`（16 / 175）、`vitest run test/web`（59 / 590）、`check-undefined`、`check-vue-tags`、`git diff --check`，加上真实页面回归（详情页季面板、`/setting/trash`、首页季卡横幅，0 console error）。

以下是**核对后确认存在**的问题，逐条修掉。

## 1. `web/AGENTS.md` 的 localStorage 规则与新增模块自相矛盾

- 规则原文：「浏览器本地数据统一从 `@/storage` 读写，不要在业务代码里直接访问 `localStorage`（主题首帧同步读取是**唯一例外**）」。
- 12-14 新增的 `utils/bangumiSearchPreferences.ts` 直接在 `localStorage` 上按系列读写检索偏好，并在 AGENTS 另一处（同步章节）已经写成「保存在浏览器 localStorage」。
- 两处都叫 AGENTS，一个说只有一处例外、另一个描述第二处例外，读的人无法判断该按哪条写代码。

改法：把例外写成清单，并给出**为什么必须是同步读取**——`useBangumiSync()` 在 `setup()` 里就要拿四个参数的初值，异步存储只能在挂载后回填，回填前渲染的默认值会被紧随其后的 `watch` 写回去，等于把用户的检索习惯清掉。同时补一句「新增例外必须同时改这一条」。

没有改成 `StorageDatabase`：那会引入上面这个竞态，收益只是把 3KB 的键挪个位置；例外清单才是这条规则真正缺的东西。

## 2. `web/AGENTS.md` 匹配步描述已过期

12-14 的 `eb3fd48` 移除了 `collapse-tags`，`docs/modules/web/bangumi-sync.md` 已改成「直接展示全部已选标签」，但 AGENTS 里那句还写着「条目多选框**压缩**已选标签」。按 AGENTS 实现会再把折叠加回去。

改法：AGENTS 同步成「直接展示全部已选标签（不折叠成 +N），输入只用于筛选候选，选中后清空输入」，并指向 `bangumiSearchPreferences.ts`。

## 3. 跨端边界数字各写一份

| 数字 | 服务端 | 前端 |
| --- | --- | --- |
| 图片下载单次条目上限 10 | `server/src/schema/images.ts` `.max(10)` | `web/src/utils/bangumiImagePick.ts` `splitDownloadGroups()` 里 `const limit = 10` |
| 成员关键词条数上限 50 | `server/src/schema/bangumi-sync.ts` `.max(50)` | `web/src/utils/bangumiSearchPreferences.ts` `strings(..., 50, ...)` |

两处都是本次窗口内新增的前端代码复制了服务端已有的边界。改了上限而漏改另一边时，图片那条表现为「同步整批 400」，关键词那条表现为「界面能勾、请求被拒」，都错在看不见的地方。这与 `shared/bangumi-search.ts` 开头写下的口径（跨端共用的边界放 shared，不要各写一份）直接冲突。

改法：

- 新增 `shared/bangumi-images.ts` 的 `BANGUMI_IMAGE_SUBJECTS_MAX = 10`，`schema/images.ts` 与 `splitDownloadGroups()` 都改用它。
- `shared/bangumi-search.ts` 新增 `BANGUMI_MEMBER_KEYWORDS_MAX = 50`，`schema/bangumi-sync.ts` 与检索偏好截断都改用它。

未动的同类遗留：`web/src/utils/bangumiSync.ts` 的 `MAX_SUBJECTS_PER_SEASON = 3`（对应 `schema/bangumi-sync.ts` 的 `.max(3)`）是本次窗口之前的代码，不在这次范围内，记在这里以免下次又当成新问题。

## 4. `deleteLibraryTrash(root, [])` 会被服务端当成「清空该根」

- 服务端语义（`server/src/library/trash.ts`）：`names` 缺省 = 清空该根，显式空数组 = 一个都不删。
- 前端封装（`web/src/api/library.ts`）：`URLSearchParams` 不会把空数组编码成任何参数，请求在服务端看起来就是「缺省」。

当前唯一的调用方（回收站页）每批都非空，所以**线上没出过事**；但封装层的语义与服务端相反，任何一个「勾选被筛空」的将来调用方都会触发一次不可恢复的整根删除。`2026-12-13-trash-empty-names.md` 的「边界」一节已经点名这个隐患，这次在封装层收掉：空数组直接返回 `{ deleted: 0, freed: 0 }`，不发请求。

## 5. 保存集号时对服务端返回的 id 用了非空断言

`DetailSeason.saveEpisodeNumber()` 里 `current.get(item.id)!`：服务端返回的是**整季**剧集，另一台设备刚新增的集本地没有 `Episode` 实例，`local` 为 `undefined` 时 `.syncNumberAndSort` 抛 `TypeError`，被外层 `catch` 当成保存失败弹给用户（文案是一句 JS 报错）。

改法：`flatMap` 跳过本地没有的集（它本来就不在页面上，刷新后自然出现），其余照旧同步 `sort` 与 `episodeNumber`。这属于「不该把内部异常暴露成业务失败」，不改任何正常路径的行为。

## 验证

- `pnpm exec oxfmt` 覆盖改动的 8 个源文件；`node scripts/check-undefined.mjs`（599 文件）、`node scripts/check-vue-tags.mjs` 通过。
- `pnpm --filter web type-check`、`pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- 定向测试：`test/web/bangumi-image-pick.test.ts`（31）、`test/web/bangumi-sync.test.ts`（59）、`test/web/bangumi-search-preferences.test.ts`（2）、`test/web/season-timeline.test.ts`（9）、`test/web/host-badge-scroll.test.ts`（3）、`test/server/bangumi-sync.test.ts`（31）、`test/server/episode-fields.test.ts`（5）、`test/server/bangumi-prompt-candidates.test.ts`（5）全部通过。
- 真实页面（Edge 1440、本地开发库）：`/dd03e2f0…/乱世千金…` 季面板 10 行、集号 1–5 正常、0 console error；`/setting/trash` 正常渲染；首页季卡横幅悬停滚动、右端不压收藏按钮。

## 未修但已确认的残余风险

**集号显示与排序口径不一致**：`seasonTimeline.buildSeasonRows()` 排序用 `episodeNumber ?? parseEpisodeNumber(文件名)`，而 `DetailSeason` 的标签用 `episodeNumber ?? sort`（`sort` 是文件在季内的位置）。没有空集占位时两者等价；一旦有占位且中间缺集（旧数据没有 `episodeNumber`、先同步 Bangumi 再陆续下文件），同一个行会显示成「第 2 集」而实际是第 3 集，标签会重复。

没有直接改：这是**显示语义**的选择（「按文件名集号」还是「按位置」），`docs/modules/web/detail-episode-sort.md` 明确写了「清空集号恢复按 `sort` 显示」，改它要先确认这个取舍；本地库当前没有任何带占位的季，无法用真实数据复现，只能从两条取值路径推出来。等有真实样本或明确取舍后再动。
