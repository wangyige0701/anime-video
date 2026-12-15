# 集类型标记面板无样式修复并重做视觉

- 日期：2026-12-15
- 模块：web
- 类型：修复

## 背景

详情页集类型标签弹出的选择面板（`el-popover`，`popper-class="episode-kind-popper"`）完全没有应用样式，呈现原生按钮与白底输入框。原因是 `.kind-panel` / `.kind-option` 等样式写在 `DetailSeason.vue` 的 scoped `<style>` 内、嵌在 `.season` 选择器下，而 Element Plus 把 popover 内容 teleport 到 `body`，后代选择器匹配不到 `.season` 之外的弹层内容。

## 目标与取舍

- **样式迁到弹层根节点**：把选择面板样式从 scoped `.season` 内移到非 scoped 的 `body .el-popper.episode-kind-popper` 下，按 popper 根节点做作用域；同步覆盖弹层箭头底色与描边，并加宽面板到 240px。
- **视觉重做**：面板为 12px 间距的纵向布局；三个预设按钮等分一行（30px 高、`d-4` 底、8px 圆角），选中态用主题色实底 + 600 字重；自定义输入为近黑半透明底 + `l-3` 描边，聚焦加主题色描边与 2px 透明环；「设置」按钮与输入同高；「取消设置」只在非正片时显示；所有交互控件补齐 `:focus-visible` 与禁用态。
- **可访问性**：面板加 `role="group"` / `aria-label`，预设按钮带 `aria-pressed`，自定义输入带 `aria-label`。

## 涉及文件

| 文件                                              | 改动                                                                                                     | 原因                                         |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `web/src/components/detail/DetailSeason.vue`      | 移除 scoped 内失效的 `.kind-panel*` 样式；在全局 `body .el-popper.episode-kind-popper` 下重写面板样式；弹层宽 240px、补齐 ARIA；删除未使用的 scoped `text` mixin 导入 | 修复弹层无样式并统一主题观感                 |
| `docs/modules/web/detail-episode-kind.md`         | 更新选择面板样式约束与视觉口径                                                                           | 防止样式再被写回 scoped 后代选择器           |

## 行为变化与兼容性

- 功能与请求逻辑不变；面板宽度从 216px 调整为 240px，预设按钮由 flex 换为三等分 grid，选中态改为主题色实底。
