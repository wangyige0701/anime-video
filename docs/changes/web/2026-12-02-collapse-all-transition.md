# 详情页「全部关闭」修掉 Transition 警告：提示改用原生 title

## 现象

打开任意系列详情页，控制台每次进出「全部关闭」按钮都会报：

```
[Vue warn]: Component inside <Transition> renders non-element root node that cannot be animated.
  at <ElPopper ...>
  at <ElTooltip ...>
  at <Transition name="collapse-all">
```

## 原因

`<Transition>` 只能包**单个元素**：它要拿到真实 DOM 才能挂 `enter/leave-active` 类并读样式。原写法是

```html
<Transition name="collapse-all">
	<el-tooltip v-if="activeSeasonId" ...>
		<button class="collapse-all">…</button>
	</el-tooltip>
</Transition>
```

`ElTooltip` 的根是 `ElPopper`（面板内容 teleport 到 body），渲染出来不是元素节点，Vue 无法测量与加类，于是警告并且**进出场动画其实从未生效**——按钮一直是硬出现、硬消失。

## 改法

外层 `Transition` 保留，把 `v-if` 和按钮直接放进去，提示改用原生 `title`：

```html
<Transition name="collapse-all">
	<button
		v-if="activeSeasonId"
		type="button"
		class="collapse-all"
		title="全部关闭"
		aria-label="全部关闭"
		@click="activeSeasonId = ''"
	></button
></Transition>
```

这样 `Transition` 的子节点是元素，`.collapse-all-enter-from / leave-to` 的 `opacity + translateX(6px)` 正常跑。

用 `title` 而不是继续用 `el-tooltip`：把 tooltip 套在 `Transition` 里层（`Transition` 作为 tooltip 的触发子节点）虽然可能不报错，但触发器的 ref / aria 属性要经过 `Transition` 才能落到按钮上，属于依赖 Element Plus 内部实现；而这颗按钮与 `BackToTop` 是同一套悬浮按钮形态，后者本来就用原生 `title`，保持一致更简单。

## 验证（1440 桌面，Edge）

- 进出「全部关闭」不再有 `Vue warn`（修前必现，修后 0 条）；
- 离开瞬间能抓到 `collapse-all collapse-all-leave-from collapse-all-leave-active`，180ms 后节点移除——说明动画这次真的在跑；
- 反复展开 / 收起三次都正常，`title` 与 `aria-label` 都是「全部关闭」；
- 按钮位置不变（`top: header + 16px`、`right: 28px`，42×42），截图与改动前一致；
- `vue-tsc --build` 通过，全量 `vitest` 通过。

顺带检查了其余 6 处 `<Transition>`（`BackToTop`、`GlobalLoading`、`VideoBox`、`VideoCore` 两处、`VideoTimeline`），子节点都是普通元素，没有同类问题。
