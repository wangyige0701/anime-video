# 首页卡片抽取公共骨架 `EntryCard`

- 日期：2026-12-07
- 模块：web
- 类型：重构
- 涉及模块：首页、搜索页、收藏页、历史页（卡片组件）、模块文档

## 背景

上一批把首页拆成「按系列 / 按季」两种展示后新增了 `SeasonCard.vue`，它是照着 `SeriesCard.vue`
抄出来的：海报、标题、悬停反馈、「最近看过」胶囊与白圈、右下角收藏/移除按钮、手机字号
**逐条复制**，连 keyframes 都只是换了名字（`last-viewed-ring` / `season-last-viewed-ring`）。
两份实现合计约 250 行重复的模板与样式，且此前已经在注释里承认「与 `SeriesCard` 完全一致」。

重复的代价不是行数，而是**改一次要改两处**：按钮尺寸、悬停描边、白圈强度这些值只要漏改一处，
两种卡片混排时就会出现一眼可见的不一致。

## 目标与取舍

- **只留一份卡片本体**：新建 `components/index/EntryCard.vue`，负责海报 + 标题 + 悬停 +
  `last-viewed` 标注与白圈 + 右下角操作按钮 + 手机字号 + `data-drag-visual` 锚点。
- `SeriesCard` / `SeasonCard` 只保留各自独有的部分：
  - 系列卡：合并叠层、合并角标与成员面板、多选标记与选中遮罩、`dragging` / `drop-target` 状态；
  - 季卡：所属系列角标，并把 `data-no-drag` 透传给卡片根节点。
- 收藏/移除事件在 `EntryCard` 里**不带载荷**：卡片本体不知道收藏主键是「系列 id」还是
  「合并组主系列 id」，由使用方补上（季卡必须落到主系列，否则按系列视图里收藏会消失）。
  两个使用方对外的事件名与载荷保持不变，`IndexList` / `SeriesGrid` 不受影响。
- 骨架用两个插槽划分插入点：`overlay`（链接之前，放合并叠层）与 `extras`（标注与按钮之后，
  放角标、多选标记、成员面板）。角标定位仍写在各自组件的 scoped 块里，骨架不认识业务角标。
- 海报内部的少量差异（叠层落点呼吸、选中遮罩）改用 `:deep(.img-wrap)` 命中，
  而不是为了几行样式把骨架再抄一遍。
- **不新增全局样式文件**：`EntryCard` 的样式仍写在组件 scoped 块里，`series-grid` / `image`
  混入与主题 token 的用法不变。

## 涉及文件

| 文件                                   | 改动                                                                                     |
| -------------------------------------- | ---------------------------------------------------------------------------------------- |
| `web/src/components/index/EntryCard.vue` | 新增：卡片骨架（模板 + 全部公共样式 + 单选/多选点击拦截 + 收藏/移除事件）                |
| `web/src/components/index/SeriesCard.vue` | 改为 `EntryCard` + `overlay`/`extras` 插槽；删除公共样式，保留叠层/角标/多选/拖拽状态     |
| `web/src/components/index/SeasonCard.vue` | 改为 `EntryCard` + `extras` 插槽（所属系列角标）；删除 250 余行与系列卡重复的模板与样式 |
| `docs/modules/web/entry-display.md`      | 「卡片与交互」补三层职责表：哪个文件负责什么、什么不该写进去                             |

## 行为变化与兼容性

- 视觉与交互**不变**：同一个海报比例、同一套悬停描边与投影、同一个胶囊与白圈、同一个按钮位置；
  两张卡片的差异仍是「合并叠层/角标」与「所属系列角标」。
- `last-viewed` 相关关键帧合并为 `entry-last-viewed-pulse` / `entry-last-viewed-ring`；
  系列卡的「拖拽落点与多选态不画白圈」条件原样保留（选择器改为 `.entry-card` 上的同一组类名）。
- `data-series-id` / `data-entry-id` / `data-no-drag` 通过属性透传落在 `EntryCard` 根节点，
  `IndexList` 的拖拽命中（`closest('[data-series-id]')`）与定位（`[data-entry-id]`）不变。
- `data-drag-visual` 现在由骨架统一渲染，`useSeriesDrag` 的取尺寸/回位动画不受影响。

## 验证

- `pnpm --filter web type-check`、`pnpm --filter web build` 通过；`node scripts/check-vue-tags.mjs` 通过。
- `pnpm exec vitest run`：109 文件 / 983 例通过。
- 浏览器实测（Edge + playwright-core，1440×900 与 375×812 各一遍）：
  - 按系列视图：卡片海报、标题、悬停描边、右下角收藏按钮位置与改前一致；
  - 按季视图：季卡右上角所属系列角标、左下「上次看到」位置正确，与系列卡混排时不打架；
  - 临时库（含一个 `asEntry=true` 的季）上确认季卡渲染与角标定位（真实库当前没有独立季，
    按季视图只会出系列条目）。
- 未覆盖：收藏页/历史页的移除按钮实测（本地收藏为空）；其 DOM 与收藏按钮同一套代码，
  仅图标与提示文案不同。

## 后续修正（2026-12-20）

- 上文「`data-series-id` / `data-entry-id` / `data-no-drag` 通过属性透传落在 `EntryCard` 根节点」不准确：`data-entry-id`、`data-no-drag` 是由使用方传在卡片标签上的，而 `data-series-id` 原来在 `SeriesCard` 根节点，抽取 `EntryCard` 时被一并删掉，`IndexList` 也没有补传，导致首页拖拽合并完全没反应（按下找不到 `[data-series-id]`）。
- 已在 `SeriesCard.vue` 的 `<EntryCard>` 上恢复 `:data-series-id="props.series.id"`，并加 `test/web/series-drag-contract.test.ts` 守护。详见 [2026-12-20-series-drag-attr-restore](2026-12-20-series-drag-attr-restore.md)。
