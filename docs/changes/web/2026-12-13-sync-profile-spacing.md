# 同步确认页：行间距统一、条目名候选与主季单选不再截断

- 日期：2026-12-13
- 模块：web
- 类型：修复

## 现象

同步 Bangumi 第二步（确认资料）里有两处问题：

1. 「系列标题」行与「主季」行之间的缝是 2px，「主季」与「封面图片」之间是 6px。三块 hover 高亮面板上下相接时，2px 那道缝几乎看不见，两行连成一块，与下面那道缝一宽一窄明显不齐。
2. 长标题的「用条目名」候选被压成一行省略号，并带原生 `title`；主季单选的标签也受 `el-radio` 默认 `white-space: nowrap` 影响，长季名会被挤出可见区域。

## 改法

`components/detail/bangumi-sync/ProfileStep.vue`：

- `.row + .row` 的间距从 2px 改为 **6px**，删除 `.row + .image-row` 的特例；所有行（资料行、标题行、封面行）之间的缝一致。
- 「用条目名」候选去掉 `:title`，改为 `white-space: normal` + `overflow-wrap: anywhere`：超过 `max-width: 22em` 就换行显示全名；「恢复原标题」也不再挂 title。
- 主季单选：`.el-radio` 放开 `white-space`、高度改为 `auto`，勾选圈对齐首行（`margin-top: 2px`），`.el-radio__label` 允许 `overflow-wrap: anywhere`。长标题换行完整显示。

## 验证

- Edge + playwright-core 走完整同步流程（地狱模式，2 季）进入确认资料页：
    - 三行间距实测 `[6, 6]`；
    - 「用条目名」候选无 `title` 属性，`white-space: normal`，长标题渲染成两行（高 42px）；
    - 两个主季单选无 `title`，文字完整显示。
- `vue-tsc`、`check-vue-tags` 通过，0 `pageerror`。
- 未覆盖：3 季以上、标题长到必须换行的单选（本机没有这一组候选，样式已按换行放开，实测只到一行内放得下的长度）。
