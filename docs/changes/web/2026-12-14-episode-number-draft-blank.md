# 没有集号的集，编辑框留空而不是预填序号

## 问题

上一轮把「没有集号 = 只显示季内序号」定下来之后，行首已经不再把索引拼成「第 N 集」，但编辑入口没跟上：

`beginNumberEdit()` 用的是 `numberDraft.value = String(episode.episodeNumber ?? episode.sort)`。点开一个没有集号的集（行首显示 `06`），输入框里被预填成 `6`；此时**什么都不改直接回车**，`saveEpisodeNumber()` 里 `number === (episode.episodeNumber ?? null)` 变成 `6 !== null`，就真的发出 `PUT /episode/:id/number`，把季内序号写成集号。

这不是理论路径：额外视频（NCOP、OVA、合集文件）本来就没有集号，用户点一下看看再回车，刚清掉的假集号立刻回来；而且与「那个 N 只是序号，不是官方集号」的口径正好相反——界面一边说不显示第 N 集，一边把 N 写进库。

## 方案

- `beginNumberEdit()`：`isUndefined(episode.episodeNumber)` 时草稿留空，否则保持原集号。空草稿回车得到 `number = null`，与 `episode.episodeNumber ?? null` 相等，走提前返回，一次网络请求都不会发。
- 输入框加 `placeholder="不设集号"`：空框要有解释，否则用户会以为加载失败。留空保存就是「不设置」，与清空集号同一个结果。
- 有集号的集不变：仍然预填当前值、全选，Enter 覆盖、Esc 退出。

## 影响面

- 只影响「点开编辑」这一个入口：没有集号的集不再能被一次回车写成数字，要设集号必须自己输入。
- 其它路径不变：同步时对不上的集仍提交 `episodeNumber: null`，手动清空仍走同一条接口。

## 验证

- 真实页面（3021）：找一条无集号的集（行首 `01`），点开集号——输入框为空、`placeholder` 为「不设集号」、聚焦且全选；按 Esc 退出后该行仍显示 `01`，没有写入。
- 回归：有集号的集（行首「第 1 集」）点开后仍预填 `1`、聚焦、Esc 正常退出。
- `vue-tsc`、`check-vue-tags`、`check-undefined`、`git diff --check` 均通过。本次只改组件内的一处赋值与一个属性，没有涉及排序、落库与同步逻辑，未新增用例。
