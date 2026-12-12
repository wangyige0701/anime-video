# 详情页动作提示统一为 `el-tooltip`：收藏、集类型、下拉入口

- 日期：2026-12-12
- 模块：web
- 类型：修复

## 背景

详情页播放列表里，同一行右侧的三个动作提示来自两套机制：

- 「最后观看」图标用 `el-tooltip`（深色浮层，300ms 延迟）；
- 「+ 特别篇」标签与「…」更多菜单用原生 `title`（系统提示，延迟与样式由浏览器决定）。

标题行上方的收藏星标同样是原生 `title`，与旁边「同步 Bangumi」的浮层不是一个观感。截图对比时，两者出现在同一屏，差异非常明显。

## 目标与取舍

**动作控件**统一用 `el-tooltip`，参数固定为 `show-after=300` / `hide-after=0` / `enterable=false`（与「最后观看」一致）；图标按钮保留 `aria-label`，tooltip 只负责视觉提示。

三类保留原生 `title` 的地方，都是「技术上不能包」而不是「不值得包」：

1. **`Transition` 的直接子节点**：「全部关闭」「回到顶部」等。`ElTooltip` 的根是 Fragment，包上去会触发 Vue 的「Component inside `<Transition>` renders non-element root node」，进出场动画直接失效。
2. **`el-popover` / `el-dropdown` 的 `#reference` 或默认插槽**：Element Plus 用 `ElOnlyChild` 把插槽收成唯一触发元素，里面再塞 tooltip（Fragment）会让弹层拿不到触发元素。日期重置、状态删除、主季切换都属于这一类。
3. **纯文本省略**：集标题、占位标题、文件名、长季名。它们不是动作，原生 `title` 就是「看全名」的语义。

给 `el-dropdown` 整个入口加提示时，**tooltip 必须包在 Dropdown 外层**（放进默认插槽会被 `ElOnlyChild` 吃掉），并在 `@visible-change` 时用 `:disabled` 关掉：否则菜单展开后「更多操作」的提示还浮在菜单上方。

## 涉及文件

| 文件 | 改动 |
| --- | --- |
| `DetailCollect.vue` | 星标包 `el-tooltip`，按钮保留 `aria-label` / `aria-pressed`；文案随收藏状态切换 |
| `DetailDescription.vue` | 编辑图标改 tooltip；编辑器忙碌时禁用提示 |
| `DetailImage.vue` | 海报右上角「管理图片」改 tooltip |
| `DetailImageManage.vue` | 上传入口改 tooltip，内容仍是上传进度文案；点击文件选择不受影响 |
| `DetailSeason.vue` | 「+ 特别篇」、季标题「新增」、占位「补文件」、集「更多操作」四处改 tooltip；新增 `menuOpen`，菜单展开时禁用提示 |
| `DetailDate.vue`、`DetailStatus.vue`、`MainSeasonSwitch.vue` | 补注释说明为何保留原生 `title`（在 popover reference / 文本省略） |
| `web/AGENTS.md` | 新增详情页提示约定与三类例外 |

## 实现要点

- 集类型标签的 tooltip 内容随状态取「点击标为特别篇 / 点击标为正片」；请求中（`kindRef`）禁用提示。
- 三个下拉入口（新增、补文件、更多）共用一个 `menuOpen`：任一菜单展开时，本季所有 tooltip 关闭；关闭菜单后恢复。
- `.kind`、`.episode-more`、`.upload` 等布局类仍在原元素上——`ElTooltip` 不渲染包裹元素，flex 与靠右对齐不变。
- 下拉菜单本身没有换实现，仍走 Element Plus 的 `el-dropdown`；tooltip 只是外层多一层 hover 触发。

## 行为变化与兼容性

- 悬停提示从「系统延迟 + 系统样式」变成「300ms + 深色浮层」，与「最后观看」一致。
- 菜单照常点击展开，菜单开启时不再有 tooltip 叠在上面。
- 收藏、编辑、上传、改集类型的点击行为不变；无接口与数据结构变化。

## 验证

- `pnpm --filter web type-check`、`check-vue-tags`、`check-undefined` 通过。
- Edge（playwright-core，1440×950，`127.0.0.1:3021` 真实详情页）逐项读取浮层文案：
  - 集类型 → `点击标为特别篇`；更多 → `更多操作`；收藏 → `加入收藏`，点击后 `取消收藏`；
  - 季标题「新增」→ `给这一季新增视频`；简介编辑 → `编辑剧情简介`；海报管理 → `管理图片（上传 / 排序）`；上传入口 → `选择图片上传（一次最多 20 张）`。
- 点击「更多操作」：`.el-dropdown-menu` 正常展开、位置在按钮下方，tooltip 消失；`Escape` 可关闭。
- 拦截写接口后点击「+ 特别篇」：只发出 1 次 episode 写请求，播放器没有打开（`stopPropagation` 未被 tooltip 破坏）。
- 点击图片管理里的上传入口：`filechooser` 正常弹出。
- 全程 0 `pageerror` / 0 console error。
- 未验证：有「待补」占位的季（本机库没有可复现的占位夹具；补文件入口与已测的两个下拉是同一结构）；触屏（tooltip 本来就不显示）。

## 关联文档

- `web/AGENTS.md`「系列、季、集数据方案」末尾的提示约定
- `docs/modules/web/season-detail.md`（季详情复用同一套 `DetailSeason`，本改动一并生效）
