# 详情页主季切换器 + 资料区改读主季

## 背景

数据层与接口已经就位（主季指针 + 投影 + `PUT /series/:seriesId/main-season`），但详情页仍然把
`series.value` 直接交给元数据控件与简介组件，于是出现两个问题：

1. 有主季时，编辑「简介 / 类型 / 状态 / 上线时间」写的是**系列自身字段**（投影读不到），
   改完看起来没生效；
2. 用户无法选择「这个系列的资料到底取自哪一季」——多季作品只能被动接受第一季。

## 做了什么

### 1. 资料区按指针分流

`[name].vue` 新增 `detailProfile`，喂给 `DETAIL_SERIES_DATA` 与两个 `DetailDescription`：

| 状态 | `detailProfile` | 编辑落到 |
| --- | --- | --- |
| 有主季 | `createSeasonProfile(主季, profileFallbackOf(系列))` | `PUT /season/:id/*` |
| 没有主季 | `series.value` | 四个系列单字段端点（写系列源数据） |

季字段为空时回落系列，与首页卡片的回落链同向，避免「列表有日期、详情空白」。
标题仍然走 `TextEditor → series.updateTitle`（服务端在有主季时写主季），返回的是投影后的标题。

### 2. 主季切换器 `MainSeasonSwitch.vue`

- **候选**：`subjectIds` 非空的季 —— 切到一个没绑条目的季，详情页立刻变成空资料；
- **门槛**：`useEditable()`（电脑形态 **且** 有管理权限）且候选 ≥ 2。手机、只读设备、
  只有一个候选时整块不渲染，不是禁用；
- **切换**：`series.updateMainSeason(seasonId)` → `PUT /series/:seriesId/main-season`，
  乐观写指针、失败回滚，成功时用服务端返回的投影摘要覆盖本地字段（不再拉一次详情）；
- 只列**本系列**的季：主季必须属于本系列，合并组的成员季不在候选里。

### 3. 本地季标题同步

系列标题端点在有主季时实际写的是主季标题，所以 `Series.updateTitle()` 成功后要把主季的本地标题
一起改掉（`Season.syncTitle()`）。否则切换器上的 chip 会停在旧名字，用户会以为标题没保存。

## 兼容

- 没有主季的系列：`detailProfile` 就是 `series.value`，编辑行为与改造前完全一致。
- 指针悬空（季目录被删）：`mainSeasonOf` 为 `undefined`，自动回落到系列自身字段。
- 首页卡片、筛选、排序、时间轴都不用改：列表 DTO 的系列字段本来就是服务端投影后的值。

## 验证

- 全量 `vitest` 140 文件 / 1331 例通过；`web type-check`、`pnpm --filter web build`、
  `oxfmt`、`check-vue-tags`、`check-undefined` 全部通过。
- 未做真机视觉回归（本机无法访问 `api.bgm.tv`，且需要两台以上已绑定季的真实数据）；
  切换器在「无候选 / 单候选」时的不渲染由 `candidates.length >= 2` 直接保证。

## 主要文件

- `web/src/components/detail/MainSeasonSwitch.vue`（新增）
- `web/src/views/[seriesId]/[name].vue`（`detailProfile`、切换器接线）
- `web/src/data/series.ts`（`applySummary` / `updateMainSeason` / 标题同步）
- `web/src/data/season.ts`（`syncTitle`）
- `web/src/api/series.ts`（`setSeriesMainSeason`）
