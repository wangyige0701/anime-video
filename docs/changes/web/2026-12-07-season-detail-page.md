# 季详情页 `/season/:seasonId`：路由、资料回落与集列表面板复用

- 日期：2026-12-07
- 模块：web
- 类型：功能
- 涉及模块：路由、首页跳转、详情页组件、季数据层、测试、模块文档

## 背景

设计 `02` 6.2 要求季卡片能落成一个完整页面：头图、季资料、集列表、播放都按「这一季」来。
此前季卡片只能跳回主系列详情页（`IndexList.targetOf()` 留了切换点），季级数据接口与服务端
三段同步接口都已就绪，缺的是页面本身。

## 目标与取舍

- **一份控件，两种写入目标**：`DetailMetadata` / `DetailTypes` / `DetailStatus` / `DetailDate` /
  `DetailDescription` 原来写死 `Series`。新增 `data/profile.ts` 的两个接口（`EditableProfile`、
  `DescriptionTarget`），控件只认接口：
    - 系列详情页直接传 `Series`（四个单字段端点）；
    - 季详情页传 `utils/seasonProfile.ts` 的包装对象，所有写入落到
      `PUT /data/season/:seasonId/profile`（季资料本就是聚合补丁语义，**不新增季的单字段端点**）。
      这样季页没有第二套元数据表单，也不需要给每个控件加 `mode` 分支。
- **展示回落只在一处**：季字段为空（空串 / 半截日期 / 空数组 / 状态 0）时展示所属系列的值。
  列表条目早就在 `entries.ts` 里回落到系列主节点，详情页必须同规则，否则「列表有日期、详情空白」。
  回落只影响展示与控件初值，编辑仍写季字段（写空 = 清空，之后继续回落）。
- **首帧不能读空对象**：季还没加载时元数据控件已渲染，`season.types.length` 会直接抛错。
  `emptyProfile()` 提供一个「读空值、写空实现」的占位，加载完成后换成真实包装对象。
- **集列表复用季面板**：`DetailSeason` 只加一个 `sortable` 开关（季页只有一季，没有顺序可调），
  折叠标题栏保留——它是这组集的标题行与吸顶行，也承载季标题编辑，隐藏它等于把已有信息砍掉。
- **跳转目标收进纯函数**：`entries.ts` 的 `entryTarget()` 决定季条目去 `/season/:id`、系列条目去
  `/<seriesId>/<name>`，季条目缺季 id 时退化为系列详情；`IndexList` 不再自己拼路由。
- **路由约束必须幂等**：`vite.config.ts` 的 `extendRoute` 给 `:seriesId` 与 `:seasonId` 加 32 位
  十六进制约束。路由文件热更新时插件会在「已加过约束」的路径上再调一次，直接 `replace` 会拼成
  `:seasonId([...])([...])`——要 64 位才匹配，页面静默空白（不报错，最难查）。改为「已含 `:param(` 即跳过」。
- **浏览记录不在这里写**：与系列详情页一致，只有 `VideoBox.setVideo()` 写入。打开页面只是看看，
  不该算看过。

## 涉及文件

| 文件                                                                                                   | 改动                                                                                                 |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `shared/web-route-config.ts`                                                                           | `WebRoute.SEASON`                                                                                    |
| `web/vite.config.ts`                                                                                   | `extendRoute` 同时约束 `:seasonId`，并改为幂等                                                       |
| `web/src/views/season/[seasonId].vue`                                                                  | 新增：页面骨架（面包屑、头图回落、标题编辑、资料区、集面板、播放、404 回首页）                       |
| `web/src/utils/entries.ts`                                                                             | 新增 `entryTarget()`                                                                                 |
| `web/src/components/index/IndexList.vue`                                                               | 改用 `entryTarget()`，删掉自拼路由的 `targetOf()`                                                    |
| `web/src/data/profile.ts`                                                                              | 新增：`EditableProfile` / `DescriptionTarget`                                                        |
| `web/src/utils/seasonProfile.ts`                                                                       | 新增：季资料回落包装、`emptyProfile()`、`profileFallbackOf()`                                        |
| `web/src/data/season.ts`                                                                               | 新增 `updateDescription/updateDate/removeDate/updateTypes/updateStatus/removeStatus` 与四个 `xxxRef` |
| `web/src/components/detail/{DetailMetadata,DetailTypes,DetailStatus,DetailDate,DetailDescription}.vue` | 改为面向接口；`DetailDescription` 的 prop `series` → `profile`                                       |
| `web/src/views/[seriesId]/[name].vue`                                                                  | 跟随 `DetailDescription` 的 prop 改名                                                                |
| `web/src/components/detail/DetailSeason.vue`                                                           | 新增 `sortable` 开关（季详情页不提供季拖拽）                                                         |
| `test/web/{entry-target,season-profile}.test.ts`                                                       | 新增：跳转目标 3 例、资料回落与写入 9 例                                                             |
| `docs/modules/web/season-detail.md`、`docs/modules/web/entry-display.md`、`web/AGENTS.md`              | 新增页面文档与规范同步                                                                               |

## 行为变化与兼容性

- 首页按季视图的季卡点击从「主系列详情页」变为「季详情页」，这是本批次的功能目标；
  按系列视图、搜索页、收藏页、历史页的跳转不变。
- 元数据控件的行为对系列详情页**没有任何变化**（接口由 `Series` 结构性满足）。
- `DetailDescription` 的 prop 由 `series` 改名为 `profile`（只影响内部调用方，两处已同步）。
- `/season/<非 32 位 id>` 现在直接不匹配路由；`/season/<不存在的 id>` 回首页。

## 验证

- `pnpm --filter web type-check`、`node scripts/check-vue-tags.mjs`、`pnpm exec vitest run` 通过。
- 浏览器实测（Edge + playwright-core，1440×900 与 375×812，真实库 `异世界悠闲农家 第二季`）：
    - 头图回落系列图集（季自己无图）显示 3 张并可拖动轮播，右上角出现排序入口；
    - 资料区回落系列的类型 / 状态 / 上线时间，简介回落系列简介；
    - 集面板标题栏（季名 + 共 12 集）与集卡片正常，季拖拽手柄不出现；
    - 面包屑回到系列详情页；窄屏标题不再被「所属系列」标签挤成三行（窄屏隐藏该标签）；
    - 系列详情页回归：两个季面板头部、简介、元数据、24 个集卡片均正常，无 console 报错。

## 未覆盖（后续批次）

- 季级「同步 Bangumi」入口与对话框：服务端 `POST /data/season/:seasonId/bangumi/*` 已就绪，
  前端入口属下一批（与 P4 的确认页改造同源）。
- 「条目资料」面板在季页的独立形态（多图选择与排序）：随 P4 一起做。
