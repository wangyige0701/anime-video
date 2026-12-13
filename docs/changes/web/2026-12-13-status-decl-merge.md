# 合并重复的状态引用声明

- 日期：2026-12-13
- 模块：web
- 类型：规范

## 背景

布尔状态统一用 `useVueStatusRef()` 之后，有三处文件里出现「已经有一个状态引用，又另起一个」：
`IndexList.vue`（`status('loading','over')` + `dragStatus('dragFlipped')`）、详情页（`status('waiting','sorting')` + `memberStatus('membersReady')`）、`useBangumiSync`（`status('matching','previewing','applying')` + `flowStatus('started')`）。

同一组件里两套状态对象没有任何收益：模板要在 `status` 和 `dragStatus` 之间挑，`.onXxx()` 的实例也分裂成两个，读代码的人还得先确认「这个开关在哪个对象上」。

## 改法

开关并进**同一个**状态引用，模板与逻辑统一读 `status.xxx`：

- `IndexList.vue`：`useVueStatusRef('loading', 'over', 'dragFlipped')`，拖拽浮层翻面读 `status.dragFlipped`。
- 详情页：`useVueStatusRef('waiting', 'sorting', 'membersReady')`，成员就位并入，`status.onMembersReady()` / `offMembersReady()`。
- `useBangumiSync` 的 `flowStatus('started')` 同样并入它的 `status`。那两行改动与同步确认页的其它调整在同一个文件里，随那次提交一起走（见 [2026-12-13-merged-per-series-main-season](2026-12-13-merged-per-series-main-season.md)）。

## 验证

- 全仓库扫描「同一文件出现两次 `useVueStatusRef(`」：改前 3 处，改后 0 处。
- `vue-tsc`、`check-vue-tags`、`oxfmt --check` 通过；首页加载 40 张卡片、0 console error。
- 未验证：拖拽卡片翻面动画的视觉回归（`dragFlipped` 只是换了宿主对象，读写的仍是同一个 ref，状态语义未变）。
