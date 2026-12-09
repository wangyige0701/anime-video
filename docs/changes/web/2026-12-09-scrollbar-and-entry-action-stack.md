# 抽屉结果区、筛选内容带换掉默认滚动条；回首页后「添加动画」消失

## 一、详情页抽屉里还是原生滚动条

### 现象

「从网络获取」抽屉右侧是一条 Windows 原生灰轨道（带箭头、浅色），压在深色抽屉边上。

### 根因

`SourceSearchDrawer.vue` 的结果区是原生滚动：

```scss
.result {
	display: flex;
	flex-direction: column;
	gap: 14px;
	flex: 1 1 auto;
	min-height: 0;
	overflow-y: auto;
}
```

项目约定统一用 `el-scrollbar`（`assets/elements/scrollbar.scss`），原生条不受主题控制。这个抽屉是 P9 后加的，漏了这条。

### 修法

```html
<el-scrollbar v-loading="loading" class="result">
	<div class="result-body">…</div>
</el-scrollbar>
```

```scss
.result {
	flex: 1 1 auto;
	height: auto;
	min-height: 0;
}
.result-body {
	display: flex;
	flex-direction: column;
	gap: 14px;
	padding-right: 8px;
}
```

- 这是「占满剩余高度」的滚动区（搜索框、提示、页脚都是 `flex: 0 0 auto`），所以**不写 `max-height`**：`height: auto` + `min-height: 0` 让 flex 决定高度。`el-scrollbar` 根节点的默认 `height: 100%` 会和 flex-basis 打架，显式改成 `auto`。
- 内容侧留 8px 右内边距，6px 覆盖式滑块才不会压住右侧「复制磁力 / 迅雷下载」与「N 条」。

### 同批排查的其它滚动条

| 位置                                                       | 结论                                                                                                                                                 |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `IndexFilterBar.vue` 窄屏内容带                            | **也有原生条**（`overflow-y: auto` + `max-height: 24vh`），一并改成 `el-scrollbar max-height="var(--filter-content-max)"`，排版移到 `.content-inner` |
| `create-entry.scss` 的 `.pick-bar`、`HorizontalScroll.vue` | 已用 `scrollbar-width: none` 藏掉原生条，不动                                                                                                        |
| `PairingGate.vue`                                          | 整页配对门（`position: fixed; inset: 0`）的页面级滚动，不改：手机上是瞬时覆盖式条，换成 `el-scrollbar` 反而多一条可见滑块                            |
| 其余抽屉 / 对话框 / 图片池 / 同步面板                      | 已是 `el-scrollbar`（`CreateEntryDrawer`、`SyncDialog`、`ImagePicker`、`DetailImageManage`、`EpisodeList`）                                          |

窄屏筛选内容带用 `max-height="var(--filter-content-max)"` 而不是 CSS 直接写 `max-height`：这条变量只在 `@include device.mobile` 块里定义，桌面 `var()` 失效 → 退回 `none`，正好是「单行铺开、不限制高度」的默认行为。

## 二、从详情页回首页，「添加动画」按钮消失

### 现象

首页右下角的悬浮「添加动画」还在；进任一详情页变成「添加季」；后退回首页后按钮**整个消失**（不是变成「添加季」，是没有了）。

### 根因

`utils/createEntry.ts` 的注册表只有一个槽位：

```ts
const current = shallowRef<CreateEntryAction | null>(null);
export function useCreateEntryAction(action) {
	const stop = watchEffect(() => {
		current.value = toValue(action);
	});
	onUnmounted(() => {
		stop();
		current.value = null;
	});
}
```

首页在 `App.vue` 的 `keep-alive :include="[WebRoute.INDEX]"` 白名单里，**从详情页返回时不会重新挂载**，`watchEffect` 的依赖（`editable`）也没变，因此不会重跑。详情页卸载时把唯一槽位清空 → 首页没有任何机会写回去 → 按钮永远不渲染。首页进详情页的顺序反过来也一样：谁最后卸载谁负责清空，与「当前在哪一页」无关。

### 修法

注册表改成**按页面分条的栈**，单独成文件 `utils/createEntryRegistry.ts`（纯状态逻辑，不导入 `.vue`，这样 `test/web/` 能直接测）：

- `owner = Symbol()` 标识每次注册；`onUnmounted` 只删自己那条（`dropRegistration`），栈顶自然回落成首页那条；
- `onActivated` 重新把自己顶到栈顶（缓存复访时不重跑 `watchEffect`，不重新登记就会显示上一个页面的文案）；
- 被挂起（`instance.isDeactivated`）的页面**不再抢栈顶**：首页与详情页共用同一份权限状态，`editable` 容易被带着重算，隐藏页的文案变化不该盖掉当前页。

踩到的第二个坑：第一版用 `version.value++` 当变更通知，结果 `++` 本身就是「读 + 写」——写栈的 `watchEffect` 读到了自己写的 ref，首页与详情页同时存活时互相触发成死循环，Vue 抛 `Maximum recursive updates exceeded`，渲染被中断后按钮**文案卡在「添加季」**（点击行为却是对的，因为 `runCreateEntry()` 读的是栈）。改成普通数组 + `triggerRef(tick)`：只通知订阅者、不读值。

## 验证

浏览器（Edge + playwright-core，1440×1000，真实片库）逐态读数：

| 阶段            | `.action-add` 数量 | `title`           |
| --------------- | ------------------ | ----------------- |
| 首页            | 1                  | 添加动画          |
| 进详情页        | 1                  | 添加季            |
| 后退回首页      | 1                  | 添加动画          |
| 二次进 / 二次退 | 1 / 1              | 添加季 / 添加动画 |

- 全程无 `Maximum recursive updates exceeded`，点击「添加动画」打开的是标题为「选择动画」的抽屉（`runCreateEntry` 走栈顶动作）。
- 抽屉探针：`.result` 为 `.el-scrollbar`，`wrap` 带 `hidden-default`（原生条已隐藏），竖向 bar 6px @ `right: 2px`、滑块 `l-8` 0.35、`scrollHeight > clientHeight` 可滚；搜索框与页脚仍在原位（`result` 814px + `actions` 36px 正好填满抽屉体）。
- 窄屏（390×780）筛选栏：内容带 `max-height` 187.2px（24vh）、`scrollHeight` 372、可滚到底（`scrollTop` 185），无原生条。
- 全站扫描（首页 / 首页展开筛选 / 详情页 / 设置页）：不存在「`overflow` 为 auto|scroll 且内容溢出、又没藏原生条」的元素。
- `pnpm --filter web type-check`、全量 `vitest`（134 文件 / 1269 例）、`oxfmt` 通过。
