# 移动端详情页标题与下方内容的间距

## 问题

窄屏详情页里，大标题「FX战士久留美」与下面的封面图、右侧信息卡之间几乎贴着，没有呼吸感。

## 根因（已实测）

标题行是 `.top` 的**前一个兄弟节点**：

```vue
<div v-if="isMobile" class="title-row mobile-title">…</div>
<div class="top"><DetailImage /><div class="info">…</div></div>
```

但窄屏样式把 `.mobile-title` 写在了 `.top { … }` 里面：

```scss
.top {
	.mobile-title { margin-bottom: 12px; }
}
```

编译成 `.top .mobile-title`，而标题行不在 `.top` 内 → **这条 `margin-bottom` 从未生效**。
实测（Edge，390×844，`isMobile`）：

```
titleRow.bottom = 120   topBlock.top = 120   gap = 0
marginBottom = "0px"    marginBottomMatched = false
```

同一处位置错误还带走了另外三条规则，它们也从未命中过（移动端 `.top` 里的 `.title-row`
根本不会渲染，那是桌面布局的节点）：

- `.top .title { font-size: 1.15rem }`（写了两遍）——窄屏标题实际一直按桌面 `1.6rem` 渲染；
- `.top .title-row { flex-wrap: wrap; gap: 8px }`。

## 改法

把窄屏标题规则移到 `.detail` 层级，与标题行真正的位置一致：

```scss
@include device.mobile {
	.mobile-title {
		// 标题字号大，12px 仍然贴；16px 与信息卡内部 8px 的行距拉开层次
		margin-bottom: 16px;
	}

	.top {
		gap: 12px;
		margin-bottom: 14px;
		.info { gap: 8px; font-size: 0.875rem; }
	}
}
```

顺带删掉上面那三条失效规则（`font-size` 重复写了两遍），它们只是让「窄屏标题应该更小」
这个意图看起来已经实现，实际没有。

**字号保持不变**：窄屏标题仍是 1.6rem（25.6px）。改字号是视觉决策，不在这次「补间距」的
范围内；如果希望按原注释的 1.15rem 收小，需要单独确认。

## 验证

- 修复后同一测量点：`titleRow.bottom = 120`、`topBlock.top = 136`、**`gap = 16`**、
  `marginBottom = "16px"`、`matched = true`。
- 截图对比：标题与封面/信息卡之间出现均匀间隙，右侧信息卡与封面的顶边仍然对齐。
- `vue-tsc`、`check-vue-tags`、`git diff --check` 通过，页面无 `pageerror`。

## 样式清理排查

对本次涉及的两个文件做了「样式类 vs 模板使用」比对（排除 `:deep()`、`map.get()`、
`device.mobile` 这类假阳性）：

- `[seriesId]/[name].vue`：样式类 18 个，全部在模板或动态 class 中出现；本次已删的
  4 条失效规则即全部死样式。
- `IndexFilterBar.vue`、`views/index.vue`：未使用的名字都是 `map.get` / `device.mobile` /
  子组件类名，没有可删的死规则。
