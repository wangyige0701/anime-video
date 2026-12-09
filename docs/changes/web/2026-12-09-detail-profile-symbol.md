# 详情页资料 surface 拆成两个 provide，修首帧渲染报错

## 现象

打开系列详情页，控制台一次性刷出四条 `[Vue warn]` 与一条 `Uncaught (in promise) TypeError`：

- `Invalid prop: type check failed for prop "seasons" / "mainSeasonId" / "loading"` —— 期望 `Array` / `String` / `Boolean`，实际 `undefined`
- `Unhandled error during execution of render function` / `component update`
- `Cannot read properties of undefined (reading 'filter')` at `MainSeasonSwitch.vue:45`

## 根因（两个，叠在一起）

1. **首帧 `series.value` 是空对象**。`views/[seriesId]/[name].vue` 用
   `shallowReactive<{ value: Series }>({ value: {} as Series })` 承载领域对象，接口回来之前
   `series.value.seasons` / `.mainSeasonId` / `.mainSeasonIdRef` 都是 `undefined`。
   `MainSeasonSwitch` 把它们声明成必填 prop，于是既有类型警告，又在 `candidates` 里
   `props.seasons.filter()` 直接抛错，整页渲染中断。

2. **一个 symbol 被两种用途共用**。上一批把 `DETAIL_SERIES_DATA` 的 provide 从
   `Series` 换成了 `detailProfile`（`EditableProfile`），但 `BangumiSync.vue` 注入同一个
   symbol 并当作 `Series` 用（要 `seasons`、`seriesId`）。资料控件只要能读五个字段的对象，
   同步组件要真正的领域对象，两者无法共用一个 symbol——即使当时没报错，打开同步对话框也会坏。

## 改动

| 文件 | 改动 |
| --- | --- |
| `web/src/config/symbol.ts` | 新增 `DETAIL_PROFILE`；`DETAIL_SERIES_DATA` 恢复「系列领域对象」语义并写明两者为何不能合并 |
| `web/src/views/[seriesId]/[name].vue` | 同时 provide 两个 symbol；`detailProfile` 在 `!series.value.id` 时返回 `emptyProfile()` |
| `web/src/views/season/[seasonId].vue` | 只 provide `DETAIL_PROFILE`（季页没有系列领域对象） |
| `DetailMetadata` / `DetailDate` / `DetailStatus` / `DetailTypes` | 注入改为 `DETAIL_PROFILE` |
| `web/src/components/detail/MainSeasonSwitch.vue` | props 全部可选 + `withDefaults`（`seasons: []`、`mainSeasonId: ''`、`loading: false`、`editable: false`） |

`emptyProfile()` 是既有工具（`utils/seasonProfile.ts`），季详情页首帧早就用它兜底；系列详情页
现在走同一条规则。`MainSeasonSwitch` 即使收到 `undefined`，候选为空、`visible` 为假，
整块不渲染，不需要在中间态报错。

## 验证

- `pnpm --filter web type-check`、全量 `vitest`（140 文件 / 1331 例）、`check-undefined`、`check-vue-tags` 通过。
- Edge（playwright-core，无头）实际打开系列详情页与季详情页：**console 0 warning / 0 error**，
  `.detail-metadata` 正常渲染，标题正确；该系列 `subjectIds` 全空，切换器按预期不出现。
- 未验证：库里没有「同系列 ≥2 个已绑定条目的季」，切换器真正出现并点选后的页头变化仍只有类型与单测保证。
