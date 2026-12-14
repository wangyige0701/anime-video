# 合并集用区间集号，未设置集号只显示序号

## 问题

两个都是合并/额外视频场景下的集号问题：

1. 本地把一个文件装了连续几集（`01-03.mp4`、`04-06.mp4`）时，同步后集号是 1、4、7、10：详情页从「第 1 集」直接跳到「第 4 集」，看起来像漏了两集。
2. 对不上官方剧集的额外视频（NCOP、OVA、花絮）在同步后会被补上集号，还可能插在正片中间：`Season.doUpdateEpisodeNumbers()` 插入新数字时会把所有未编号的集「固化」成当前 `sort`，而预览的位置又是由 `insertEpisodeNumbers()` 按「本地原有集号」排出来的。

原因不在合并判定——那一直由模型负责（`parseAlignResult()` 的数组值，预览里也标了「合并 3 集」）。问题在写回：`buildSeasonPreview()` 用 `map.set(fileName, episodes[0])` 只留首集，`numberUpdates` 也只取这一个 `officialSort`，于是「覆盖 1-3」退化成「集号 1」。

规则层不能补这个缺口：`alignByRules()` 遇到集号在官方正片里不存在就交回模型，11-28 的合并集方案也明确不写「按文件名区间合并」的规则（发布组命名不可靠）。所以不需要再加一次模型调用，缺的是把模型已经给出的区间用起来。

## 方案

集号存成「起始 + 结束」，界面显示「第 1-3 集」：

- `types/videos.d.ts`：`Episode.episodeNumberEnd?: number`，缺省或 ≤ `episodeNumber` 都表示单集。
- 服务端 `Episode.normalizeNumberEnd()`：写入与读取各收口一次，库里被手工改过的 `3-1` 不会进 DTO。
- `Season.updateEpisodeNumbers(updates, ends)`：`updates` 里每一项整体重写区间，没出现在 `ends` 里的按单集处理。手动改集号（接口只收 `episodeNumber`）与换源还原资料都走这条路径，不会残留旧区间；换源快照一并带上 `episodeNumberEnd`。
- `buildSeasonPreview()`：`mergedNumberEnd()` 只在覆盖的官方集是**连续整数**时给结束值。模型偶尔把 1、2、4 塞进一个文件，写「1-4」等于凭空多出一集。
- 同步 `apply` 与 schema：`episodeNumberEnd` 与 `episodeNumber` 一起下发，结束值不大于起始值时忽略。
- 前端 `episodeChangeFields()` 同时比起始值与结束值（`1-3 → 1` 也算变化），`buildApplyInput()` 原样提交；预览行文案改成 `未设置 → 1-3`。
- 详情页行首：有集号显示「第 1 集 / 第 1-3 集」；**没有集号的集只显示季内序号**（`01`，等宽数字 + 轻微降透明），不再拼「第 N 集」——那个 N 只是索引，写成官方集号会误导。占位本身是官方集号，照旧显示。
- `shared/episode-number.ts` 新增 `formatEpisodeRange()`：详情页与同步预览共用一份拼法。

顺序与「不补数字」：

- `buildSeasonPreview()` 不再用 `insertEpisodeNumbers()` 算位置：对得上官方集的按官方集号升序在前，对不上的排在正片之后（保持文件名顺序）。`position` 就是这个顺序里的序号，勾选重排后原样写入 `order`。以前按「本地原有集号」排序，额外视频若被写过数字就会插回正片中间。
- 删掉 `doUpdateEpisodeNumbers()` 里的「固化未编号集」：没有集号的行现在显示季内序号，位置变化不再需要冻结数字；保留它只会让额外视频凭空得到「第 13 集」，之后分不清是正片还是附赠内容。集号只能来自官方或用户手动设置，也随时可以清空。
- 已经固化的旧数字要能清掉：`apply` 里对不上的集提交 `episodeNumber: null`（schema 接受 `nullable`），服务端按清空处理；`episodeChangeFields()` 把「本地还有旧集号的对不上行」判为变化，默认勾选后同步即清空，预览文案显示 `6 → 清空`。不勾选则保持原样。

## 影响面

- 全合并季（12 集 4 个文件）从「1、4、7、10」变成「1-3、4-6、7-9、10-12」。
- 混合场景（1、2、3-4、5）只影响那一个合并文件，后续集号不前移，缺集仍看得出来。
- 没有合并结果的季行为完全不变：`episodeNumberEnd` 不写，标签与之前一致。
- 有未匹配文件的季，预览顺序会变：额外视频从「按旧集号插在中间」改成「排在正片之后」，勾选重排后写入 `sort`。
- 未编号的集不再被补数字；旧库中已经被固化成「第 N 集」的额外视频，同步一次（勾选该行）或手动清空即可，清空后显示季内序号。
- 旧数据没有该字段，读取按单集处理，不需要迁移。

## 验证

- `test/server/bangumi-merged-episodes.test.ts`：断言起始值 1/4 与结束值 3/6，新增「覆盖集不连续时不给区间」。
- `test/server/episode-number-range.test.ts`（新增 4 例）：区间与起始值一起落库、手动改集号清掉区间、插入集号不给未编号的集补数字、结束值 ≤ 起始值按单集。
- `test/server/episode-number.test.ts`（新增 4 例）：`formatEpisodeRange()` 的单集 / 区间 / 非法区间 / 缺集号。
- `test/server/bangumi-sync.test.ts`：新增「对不上的文件排在正片之后，即使它以前被写过集号」。
- `test/web/bangumi-sync.test.ts`：合并集提交带 `episodeNumberEnd`、区间变化判为集数有变化、快照带 `episodeNumberEnds`、对不上的集提交 `episodeNumber: null` 且本地有旧数字时判为要清空。
- 全量：`test/web` 59 文件 596 例、`test/server` 69 文件 659 例通过；`vue-tsc` 与服务端 `tsc --skipLibCheck` 无报错；真实页面（3021）确认无集号的行显示 `01…08`。
- 复查补漏：点开无集号集时，编辑框原本预填季内序号，一次回车就会把序号写成集号，与「只显示序号」的目标冲突。已改为留空并加 `placeholder`，见 [2026-12-14-episode-number-draft-blank](2026-12-14-episode-number-draft-blank.md)。
