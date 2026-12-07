# 季详情页接入 Bangumi 同步：流程共用，范围可换

- 日期：2026-12-07
- 模块：web
- 类型：功能
- 涉及模块：Bangumi 同步面板、季详情页、接口层、季数据层、测试、模块文档

## 背景

服务端季级三段接口（`POST /data/season/:seasonId/bangumi/*`）已就绪，季详情页缺入口。
面板原本写死系列级：`useBangumiSync` 里直接调 `/series/:id`，`SyncDialog` 的文案、搜索范围、
「系列信息」分组也都按系列写。若照抄一份季级面板，等于把「匹配 → 预览 → 勾选 → 写入」
四个状态机复制一遍，两边迟早走岔。

## 目标与取舍

- **流程只写一份，范围抽成对象**：

    ```ts
    BangumiSyncScope { kind: 'series' | 'season'; key; snapshot; match; preview; apply }
    ```

    `useBangumiSync(props.scope)` 只认这五个成员；`scopes.ts` 的 `createSeriesScope()` /
    `createSeasonScope()` 负责接线。`key` 同时用于检索进度过滤与补充说明额度——服务端按请求路径上的
    id 记进度，季级就是季 id（事件载荷字段名历史原因仍叫 `seriesId`）。

- **勾选规则也不重写**：季级预览只有一季，`utils/seasonBangumiSync.ts` 的
  `toSeriesPreviewResult()` 把它包成「系列 + 1 季」的形状，`diffPreview()` / `createSelection()` /
  `buildApplyInput()` 原样复用。包装时系列段填空值，与空快照比较恒为「相同」，
  所以季级提交里不会出现 `series` 段（有用例锁住）。
- **提交形状单独适配**：`flattenSeasonApply()` 取出 `seasons[0]`（季级请求体是平铺的一个季），
  只剩 `seasonId` 时返回 `null`，不发起空写入。
- **面板按 `scope.kind` 收敛三处**：步骤条第 1 步文案、说明页文案与「搜索范围 + 成员关键词」
  （季级不出现）、`ProfileStep` 的「系列信息」分组（季级不渲染，避免一排永远「保持当前值」的空行）。
- **只面向电脑端**：入口沿用 `useEditable()`（电脑形态 + 管理权限），手机上不渲染，
  面板也不做窄屏适配——不为它在 375px 下调布局。这条同时写进 `web/AGENTS.md` 与模块文档。
- **写入后要重取 DTO**：季级 `apply` 只返回「写了哪些字段」，页面需要完整季 DTO。
  `Season.syncFromDto()` 把新值写回同一个缓存实例（`new Season(dto)` 命中缓存会直接返回旧实例），
  再广播 `refreshEmitter('series')`，首页按季视图的标题/日期/封面才会跟着变。

## 涉及文件

| 文件                                                                    | 改动                                                                            |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `web/src/components/detail/bangumi-sync/useBangumiSync.ts`              | `BangumiSyncInput` 改为 `{ scope }`；接口调用与进度过滤全部走 `scope`           |
| `web/src/components/detail/bangumi-sync/scopes.ts`                      | 新增：`createSeriesScope()` / `createSeasonScope()`                             |
| `web/src/components/detail/bangumi-sync/SyncDialog.vue`                 | 收 `scope` + `title`；按 `scope.kind` 收敛步骤文案、说明页、搜索范围            |
| `web/src/components/detail/bangumi-sync/ProfileStep.vue`                | 新增 `showSeries`，季级隐藏「系列信息」分组                                     |
| `web/src/components/detail/BangumiSync.vue`                             | 改为传 `createSeriesScope()` + 标题                                             |
| `web/src/components/detail/SeasonBangumiSync.vue`                       | 新增：季页入口（快照只取这一季，`applied` 只发事件）                            |
| `web/src/utils/seasonBangumiSync.ts`                                    | 新增：`toSeriesPreviewResult` / `buildSeasonSnapshot` / `flattenSeasonApply` 等 |
| `web/src/api/bangumi.ts`、`web/src/@types/bangumi-sync.d.ts`            | 新增季级三段接口与 `BangumiSeasonPreviewResult` / `BangumiSeasonApplyResult`    |
| `web/src/data/season.ts`                                                | 新增 `syncFromDto()`（用服务端 DTO 刷新缓存实例）                               |
| `web/src/views/season/[seasonId].vue`                                   | 接入入口、写入后重取季详情并广播列表                                            |
| `test/web/season-bangumi-sync.test.ts`                                  | 新增 7 例：包装形状、系列段恒「相同」、快照、拆分、取值                         |
| `docs/modules/web/bangumi-sync.md`、`season-detail.md`、`web/AGENTS.md` | 补「范围」章节与「只面向电脑端」                                                |

## 行为变化与兼容性

- 系列详情页的同步行为**不变**（`scope.kind='series'` 走原来的接口与文案）；快照构造仍在入口里。
- 季详情页新增「同步 Bangumi」入口，只在电脑形态 + 管理权限 + 已配置 AI/Bangumi 时出现。
- 季级同步默认会勾选「独立展示」（`createSelection` 的既有默认：有数据即独立），
  与系列级确认页第 2 步的初始状态一致。
- 季级同步不写系列字段：面板没有「系列信息」分组，请求体也没有 `series` 段。

## 验证

- `pnpm --filter web type-check`、`node scripts/check-vue-tags.mjs`、`pnpm --filter web build` 通过。
- `pnpm exec vitest run`：112 文件 / 1001 例通过（新增 7 例）。
- 浏览器实测（Edge + playwright-core，1440×900）：
    - 季页入口存在，打开后步骤条为「1 匹配条目 / 2 确认资料 / 3 确认剧集」，
      说明页文案为「将检索 Bangumi 上与「异世界悠闲农家 第二季」对应的条目」「只处理这一季的 12 个文件」，
      且**没有**搜索范围/成员关键词那一行；
    - 系列页回归：步骤条仍为「匹配季与条目」，说明页仍显示「本地共 2 个季」并保留搜索范围行；
    - 375px 下季页不渲染同步入口（`useEditable()` 为假），符合「同步只支持电脑端」。

## 未覆盖（后续批次）

- 季级 `match` / `preview` / `apply` 的真实往返只在服务端用例层验证过（用例不出网）；
  面板里的实际检索没有在本次点开——那会真的请求 Bangumi 并消耗模型 token。
- 图片下载/上传与多图排序属 P4，季级 `apply` 目前没有 `images` 字段。
