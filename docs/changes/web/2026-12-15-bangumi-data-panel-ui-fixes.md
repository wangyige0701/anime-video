# 请求数据面板收起图标、分割线与展开态样式修正

- 日期：2026-12-15
- 模块：web
- 类型：修复

## 背景

请求数据面板的三处 UI 细节不符合预期：

1. 面板在同步对话框右侧，收起按钮却用 `DArrowRight`（箭头朝右），方向含义反了。
2. 面板左边框作为与主流程的分割线，但 `.sync-dialog` 为 `align-items: flex-start`、面板自身也不拉伸，分割线只到面板内容底部，没有撑满整行高度。
3. 顶部「Bangumi 数据」开关的展开态只是浅色 `color-mix` 底，和收起态描边按钮区分不明显。

## 涉及文件

| 文件                                                                       | 改动                                                                                                   | 原因                                     |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| `web/src/components/detail/bangumi-sync/BangumiDataPanel.vue`              | 收起按钮图标由 `DArrowRight` 换成 `DArrowLeft`                                                         | 箭头朝左表示收起右侧面板                 |
| `web/src/components/detail/bangumi-sync/SyncDialog.vue`                    | `.sync-dialog` 改为 `align-items: stretch`，移除 `.sync-inspector` 自身 `max-height`；开关展开态改为 `primary` 实底 + 粗体并加 `aria-expanded` | 分割线撑满整行；展开态与收起态明确区分   |
| `web/AGENTS.md`、`docs/modules/web/bangumi-sync.md`                        | 同步图标方向、分割线拉伸与开关展开态说明                                                               | 规范与实现一致                           |

## 行为变化与兼容性

- 分割线随主流程与面板中较高者撑满整行，不再在面板内容底部提前结束；面板内部滚动区仍由 `--panel-scroll-max` 限高。
- 「Bangumi 数据」开关展开时为主题色实底白字粗体，收起时为描边文字；`aria-expanded` 取代原来的 `aria-pressed`。
