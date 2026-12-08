# 图片选择面板换掉默认滚动条

## 现象

同步 Bangumi 的图片选择面板里，图片池是原生滚动条：Windows 上一条带箭头的灰色轨道，压在深色面板右侧，完全不属于这套界面。

## 根因

`ImagePicker.vue` 的图片池写的是原生滚动：

```scss
.pool {
	max-height: 280px;
	overflow-y: auto;
}
```

项目约定是「统一用 `el-scrollbar` 而不是原生滚动条」——原生滚动条不受主题控制（`assets/elements/scrollbar.scss` 的注释里已经写明）。这个面板是后加的，漏了这条。

## 修法

模板把两个来源（Bangumi / 已有）包进同一个滚动容器：

```html
<el-scrollbar class="pool" max-height="280px">
	<div class="pool-body">
		<template v-if="source === 'bangumi'"> … </template>
		<template v-else> … </template>
	</div>
</el-scrollbar>
```

- 两个分段共用一个滚动容器：切换来源时滚动位置不会留在另一份内容上。
- `.pool` 上不再写 `max-height` / `overflow`，高度交给 `max-height` prop；内容侧留 6px 内边距（`.pool-body`），滑块才不会压住缩略图。
- 滚动条样式沿用全局 `assets/elements/scrollbar.scss`（6px 宽、`l-8` 滑块、0.35 不透明度、圆角），不在组件里覆盖变量。

## 验证

- 主节点图片池（2 个条目 × 4 档 = 8 张，内容高 359px）实测：`.el-scrollbar__wrap` 的 `max-height` 与 `clientHeight` 都是 280，`scrollHeight` 359，竖向 `bar` 6×276、滑块 6×212 可见；横向 `bar` 为 `display: none`（没有横向溢出）。
- `.pool` 的 `overflow-y` 为 `hidden`（滚动交给 `el-scrollbar`），`.pool-body` 为 `visible`。
- 截图确认：右侧是一条浅紫圆角细滑块，与面板主题一致，不再有灰色箭头轨道。
