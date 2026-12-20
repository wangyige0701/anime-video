# 恢复系列卡 data-series-id，修复首页拖拽合并失效

- 日期：2026-12-20
- 模块：web
- 类型：修复
- 涉及模块：web

## 背景

用户反馈首页无法拖动系列卡片去合并。检查实际页面 DOM 与事件流：

- 首页 40 张 `.series-card` 均只有 `data-entry-id`，**没有任何 `[data-series-id]` 节点**（`document.querySelectorAll('[data-series-id]').length === 0`）；
- 用 CDP 真实按下并移动超过 6px 后，`.series-drag-layer` 没有出现，`body.style.cursor` 仍为空，拖拽根本没有开始；
- `IndexList.vue` 的 `@pointerdown="onPointerDown"` 第一步就执行 `target.closest('[data-series-id]')`，找不到直接返回；`useSeriesDrag.ts` 的 `updateTarget()` 同样用 `[data-series-id]` 命中落点。

追查历史：`e0e1514`（2026-12-07「首页卡片抽取公共骨架 EntryCard」）把 `SeriesCard.vue` 根节点从 `<div :data-series-id="props.series.id">` 改成 `<EntryCard>` 时删掉了该属性，但 `IndexList` 没有在 `<SeriesCard>` 上传回，`EntryCard` 自身也不知道系列 id，于是属性彻底丢失。该提交的文档误以为三个属性都会经透传落在根节点，实际遗漏了 `data-series-id`。这不是最近一周新引入的，但一直没被测试覆盖。

## 修复

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/components/index/SeriesCard.vue` | `<EntryCard>` 上恢复 `:data-series-id="props.series.id"` | 属性透传到 `EntryCard` 根节点 div，恢复 `IndexList` 与 `useSeriesDrag` 的拖拽源/落点命中 |
| `web/src/components/index/SeriesCard.vue` | 增加 `.series-card.drop-target .stack { opacity: 1 }` | 同日稍早的 `bab017b` 让 `.stack` 在主图 `is-ready` 前 `opacity: 0`，会把拖入目标的 `incoming` 反馈层一起藏掉；落点提示不应依赖主图加载状态 |
| `test/web/series-drag-contract.test.ts` | 新增静态契约测试：校验 `SeriesCard` 传 `data-series-id`、`IndexList` 的 `@pointerdown` 与选择器、`EntryCard` 根节点/海报锚点、`SeasonCard` 的 `data-no-drag`、拖入反馈规则 | 这类模板属性丢失无法被现有纯逻辑单测覆盖，加一层守卫防止再次回归 |
| `docs/modules/web/entry-display.md`、`series-merge.md`、`web/AGENTS.md` | 写明 `SeriesCard` 必须显式传 `data-series-id` 至 `EntryCard` 根节点 | 修正「属性自动透传」的错误认知 |
| `docs/changes/web/2026-12-07-entry-card-base.md` | 追加「后续修正」 | 保留原记录并注明事实错误与修复去处 |

## 行为变化与兼容性

- 首页系列卡恢复原有拖拽交互：按下移动超过 6px 出现翻转浮层，悬停到合法目标时目标卡片出现 `.drop-target` 与 `incoming` 落点层，松手走既有 `mergeSeries()` 流程；点击跳转、右下角收藏按钮、合并角标、拖拽期间滚动与触底加载均不变。
- 季卡仍由 `data-no-drag` 排除，不参与合并拖拽；收藏/历史页的 `SeriesGrid` 不监听拖拽，不受影响。
- 其余本周改动复查：`bab017b` 引入的卡片流光变黑已由 `c77066b` 修复；`d79052a`（移动端分页 12 条）、`096b3bd`（路由滑动）、`16a04a3`（视图重建）、`a684df6`（加载失败恢复）、`05c9ec5`（季卡归属角标）等改动未发现破坏原有交互的删除项。

## 验证

- Chromium（1440×900，连接本地 3021 开发服务）CDP 实测修复前/后：
  - 修复前：`[data-series-id]` 数量 0，按下并拖动 72px 后无 `.series-drag-layer`；
  - 修复后：`.series-card` 均带 `data-series-id`；拖动时出现 `.series-drag-layer.phase-drag` 且 `body` 为 `grabbing` / `user-select: none`；拖到第二张卡片上时目标获得 `.drop-target`、出现 `.stack-layer.incoming` 且 `.stack` 的 `opacity: 1`；
  - 移回原位松手后浮层收起，没有发出合并请求（用 CDP Fetch 拦截确认 `paused merge requests: 0`）。
- `pnpm exec oxfmt` 改动文件；`pnpm --filter web type-check`、`pnpm --filter web build`、`node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs`、`git diff --check`、`pnpm exec vitest run` 全部通过。

## 关联文档

- `docs/modules/web/entry-display.md`
- `docs/modules/web/series-merge.md`
- `web/AGENTS.md`
