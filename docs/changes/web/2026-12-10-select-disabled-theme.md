# 下拉框禁用态适配深色主题（切换页面时一闪而过的白底）

## 问题

下载设置页「类型」是 `:disabled="props.loading"`（`DownloadEngineCard.vue`）。页面刚切换过来、
设置还没读回来的时候 `loading === true`，控件处于**禁用态**；那一瞬它是亮的，等数据到了变回
可用态才暗下来，于是表现为「切换过来时一闪而过的白底」。

根因不是只读/禁用写错，而是全局样式只覆盖了可用态：

```scss
/* element-plus 2.14.5 theme-chalk/src/select.scss */
@include when(disabled) {
	background-color: getCssVar('fill-color', 'light');      // --el-fill-color-light
	@include mixed-input-border(#{getCssVar('select-disabled-border')});
	color: getCssVar('text-color', 'placeholder');
	@include e(selected-item) { color: getCssVar('select-disabled-color'); }
}
```

`assets/elements/select.scss` 当时只把 `--el-fill-color-blank` / `--el-border-color` 换成深色，
**这三个禁用态变量一个都没动**，于是落到 Element 的亮色默认值。

实测（Edge headless，1440×900，真实页面里给 wrapper 加 `is-disabled` 等过渡走完再读 computed）：

| 状态     | 底色                  | 描边                    | 值文字                |
| -------- | --------------------- | ----------------------- | --------------------- |
| 可用态   | `rgba(0, 0, 0, 0.24)` | `rgba(255,255,255,.12)` | 主题 `l-8`            |
| 禁用态（修复前） | `rgb(245, 247, 250)` | `rgb(228, 231, 237)`  | `rgb(168, 171, 178)` |

`rgb(245, 247, 250)` 压在深紫面板上就是一块白砖。

## 做了什么

只改全局 `web/src/assets/elements/select.scss`，在 `body .el-select` 的变量块里补三条，
按可用态同色系压暗一档：

```scss
--el-fill-color-light: rgba(0, 0, 0, 0.18);       // 禁用底：比可用态 0.24 更淡
--el-select-disabled-border: rgba(255, 255, 255, 0.1);
--el-select-disabled-color: rgba(255, 255, 255, 0.45);
```

不写到组件里（`el-select--panel` 等变体类只管尺寸），也不新增类选择器——Element 的禁用态
全部走这三个变量，覆盖变量即可，同时管住值文字与描边。

改前确认过 `--el-fill-color-light` 在 `select` 内部只被禁用态引用（`option.scss` /
`select-dropdown.scss` 都没有用它），因此不会污染下拉项 hover 与选中态。

## 验证

把 `GET /data/settings` 人为拖慢 2.5s，在 `props.loading === true` 的真实窗口里读 computed：

- 加载中（`is-disabled = true`）：`rgba(0, 0, 0, 0.18)` 底 + `rgba(255,255,255,.1)` 描边 + 45% 白文字
- 加载完成后（`is-disabled = false`）：`rgba(0, 0, 0, 0.24)` 底 + 主题色文字

两张元素级截图：禁用态是「比可用态淡一档的深色框」，不再有白底；换到可用态只有明暗变化，
没有从亮到暗的跳变。页面无 `pageerror`。

## 顺带

`docs/modules/web/element-theme.md` 与 `web/AGENTS.md` 的输入框/下拉框配色约定里补了
「禁用态是另一组变量，不覆盖就回落亮色默认值」，避免下一个控件再踩同一处。
