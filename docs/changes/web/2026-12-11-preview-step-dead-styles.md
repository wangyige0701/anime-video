# 清理 Bangumi 预览步的死样式（旧行式布局遗留）

## 背景

修完移动端详情页间距后，按要求扫了一遍前端的「样式类 vs 模板引用」，找可清理的无关样式。
大部分命中是误报（`<Transition>` 自动生成的 `*-enter-active`、Element 内部类 `el-popper` /
`.today` / `.highlighted`、动态拼接的 `status-id-${id}` 与 `phase-${phase}`、以及
`map.get()` / `device.mobile()` 这类 Sass 调用），逐条核实后排除。

唯一真死的是 `components/detail/bangumi-sync/PreviewStep.vue` 里的 78 行——旧版「字段对比」
行式布局的样式：

`.row-label` / `.row-body` / `.value` / `.value.old` / `.value.new` / `.swap` /
`.long` / `.long-item` / `.long-label` / `.long-text` / `.old-text` / `.new-text`

模板现在的结构是「每季一组的卡片 + 每集一行」（`.group` / `.episode` / `.ep-line` /
`.ep-meta` / `.meta-item`），这批类名在模板与脚本里都不存在，`grep` 只命中样式块本身。

## 处理

整段删除。删除后 `text.text` mixin 仍被其余规则使用（15 → 9 处），`@use` 保留。

## 验证

- `pnpm --filter web build` 成功（20:06 产物重新生成），说明 SCSS 没有因删除而缺引用。
- `vue-tsc`、`check-vue-tags`、`git diff --check` 通过。
- 其余命中项逐条核实后保留：`detail-types-popover` 由 `DetailTypes.vue` 的 `popper-class` 使用、
  `phase-drop` / `phase-return` 由 `` `phase-${dragState.phase}` `` 拼出、`highlighted` 是 Element
  自动补全自身的高亮类、`status-id-N` 由 `statusIdClass` 拼出。
