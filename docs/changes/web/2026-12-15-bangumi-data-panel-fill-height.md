# Bangumi 请求数据面板撑满右列高度

## 问题

同步对话框的请求数据面板展开后，面板内容底部与对话框底边之间空出一截（用户截图红框处）。原因是面板滚动区用写死的 `max-height: var(--panel-scroll-max)`（`calc(80vh - 168px)`）限高，与并排主流程列的实高（`sync-head` + `.body` 的 `calc(80vh - 150px)` 及其间距）对不上；外层虽已 `align-items: stretch` 把列拉到与主流程等高，但面板自身内容撑不到列底，下方空间被白白空着。

## 改动

| 文件 | 改动 | 目的 |
| --- | --- | --- |
| `web/src/components/detail/bangumi-sync/SyncDialog.vue` | `.sync-inspector` 改为 `position: relative`，去掉 `--panel-scroll-max`；`:deep(.data-panel)` 绝对定位 `inset` 填满该列（`left: 14px` 让开 `padding-left`）；窄屏堆叠（≤900px）时 `.data-panel` 回到 `position: static`，`.sync-inspector` 固定 `height: 38vh` | 面板不参与行高计算（数据再多也不会把对话框撑高），同时底边贴住主流程底边，不留空档 |
| `web/src/components/detail/bangumi-sync/BangumiDataPanel.vue` | `<el-scrollbar>` 去掉 `max-height` 属性；`.data-panel` 补 `height: 100%`；更新注释 | 滚动区改用 flex 吃掉头部之外的全部高度（`flex: 1 1 auto; min-height: 0`），内容不足时容器也撑到底 |
| `web/AGENTS.md` | 「占满剩余高度的滚动区」条目补充反例与并排面板做法；请求数据面板条目同步 | 记录「不要写死 `calc(80vh - N)`，要用绝对定位填满 stretch 列」 |
| `docs/modules/web/bangumi-sync.md` | 面板高度取满整列的说明替换原 `--panel-scroll-max` 描述 | 模块文档与实现一致 |

## 布局链路

- `.sync-dialog { align-items: stretch }` → `.sync-inspector` 高度 = 主流程列高（row 交叉轴由主流程内容决定）。
- `.data-panel` 绝对定位填满 `.sync-inspector`，自身高度按列高解析，不再靠公式估算。
- `.panel-head` 固定（flex none），`.panel-scroll`（`el-scrollbar` 根 `height: 100%`）用 `flex: 1 1 auto; min-height: 0` 收缩到剩余高度，`__wrap { height: 100% }` 内部滚动。
- 窄屏堆叠时面板回文档流，由 `height: 38vh` 给出高度，滚动区仍吃满剩余高度。
