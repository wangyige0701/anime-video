# 编辑态输入：空格不再触发折叠、只读输入框回到主题

## 1. 季标题编辑时按空格会展开 / 收起面板

**现象**：点季标题进入编辑后，输入空格时面板先折叠了一次，空格也没进去。

**根因**：季标题是 `el-collapse-item` 的头部内容。Element Plus 把空格 / 回车当作头部的展开折叠快捷键，`contenteditable` 里的按键会一路冒泡到头部，被当成快捷键处理（并 `preventDefault`，所以空格也没落进编辑器）。

**改法**（`web/src/components/common/TextEditor.vue`）：编辑态在 `.content` 上 `@keydown` 停止冒泡：

```ts
function onKeydown(event: KeyboardEvent) {
	if (status.editor) {
		event.stopPropagation();
	}
}
```

只拦编辑态，非编辑态仍是普通文本，头部的快捷键照旧；也不 `preventDefault`，空格、回车、方向键都正常输入。组件同时被「剧情简介」复用，编辑时同样不该让按键漏到外层（播放器快捷键、面板开关）。

## 2. 重新对齐时补充说明输入框变成白底

**现象**：点「重新对齐」进入只读（`disabled`）后，补充说明的 textarea 变成白底黑字，与深色面板完全不搭。

**根因**：`.el-input--panel`（`web/src/assets/elements/input.scss`）只覆写了 `--el-input-bg-color` 与 `.el-input__wrapper`。可 `type="textarea"` 的变体：

- 底色画在 `.el-textarea__inner` 上，不是 `.el-input__wrapper`；
- 禁用态走 `--el-disabled-bg-color`（默认 `#f5f7fa`），不回落到 `--el-input-bg-color`。

两处都没被覆盖，所以正常态看着正常、一禁用就露出默认白灰。

**改法**：在 `.el-input--panel` 内补齐 textarea 的底色、描边、hover/focus 与禁用态（`rgba(0,0,0,0.18)` 底、45% 白字、更淡的描边），并覆盖 `--el-disabled-*` 三个变量。正常态仍是原来的 `rgba(0,0,0,0.24)`。

## 验证

- Edge + playwright-core：季标题点编辑 → 输入 ` 测 试` → 面板 `is-active` 保持不变、`.content` 文本为「第1季 测 试」（空格真的进去了）、`contenteditable=true`；
- 注入 Element Plus 真实 textarea 结构读计算样式：正常态 `rgba(0,0,0,0.24)` / 白字，禁用态 `rgba(0,0,0,0.18)` / 45% 白字，截图无白底；
- `vue-tsc`、`check-vue-tags` 通过。
