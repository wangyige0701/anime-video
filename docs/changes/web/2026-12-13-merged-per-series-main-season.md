# 合并同步：每个系列各选自己的主季

- 日期：2026-12-13
- 模块：web/server
- 类型：修复

## 背景

合并组同步时，确认页只给「主系列」一条主季单选，提交里也只有 `series.mainSeasonId`。结果是：主系列的页头资料（简介 / 日期 / 类型 / 状态）同步完就正常，**成员系列各自的主季从来没被设置过**——点开成员系列（或把合并拆开）时页头仍是空的，看起来像「同步没生效」。

服务端原本有一条兜底：某个季绑上条目时，若它所属系列还没有主季，就把这一季设上去。但那是「碰到的第一季」，不是用户选的；而且用户想改也没有入口。

## 改法

### 服务端

- `PreviewSeason` 与 `LocalSeasonInput` 带上 `seriesMainSeasonId`（该季所属系列**当前**的主季）。确认页据此判断每个系列是「与当前一致 / 将切换 / 将设为主季」，不再拿主系列的值当所有成员的值。
- `ApplyInput` 新增 `memberSeries: Array<{ seriesId, mainSeasonId }>`。主系列继续走 `series.mainSeasonId`；重复提交主系列 id 直接拒绝（两处都能写会让「哪一个生效」取决于执行顺序）。
- 写入前校验：`seriesId` 必须在合并组里、`mainSeasonId` 必须是**那个系列**自己的季。只校验「在合并组内」不够——成员 A 拿到成员 B 的季时，投影读不到季，页头会直接空掉。
- 写入顺序同主季：季资料全部落完之后再设指针，页头不会出现「资料换了、主季还是旧的那一季」的中间态；指针没变时不写库（不把别人的指针每次重写一遍）。

### 前端

- 确认页的「主季」行从「系列资料组里只有主系列有」改成**每个系列 tab 各一行**（新分组「系列主季」）：候选只列这个系列自己的季，唯一季时默认选中并禁用，右侧状态文案按该系列自己的当前值算。
- `useBangumiSync` 用 `mainSeasonPicks: Record<seriesId, seasonId>` 记录选择，`profileTabs` 直接把 `mainSeasonOptions / mainSeasonId / mainSeasonInitial` 带给界面；提交时只把真改过的系列放进 `memberSeries`。
- 页脚计数把每个成员主季算作独立一项（`mainSeason` = 主系列 1 + 成员数）。

## 验证

- 用 Playwright 拦截 `bangumi/match` / `bangumi/preview` 造真实形状的预览（主系列 2 季 + 成员 1 季）：
    - 主系列 tab：2 个候选、可选、「将设为主季」；
    - 成员 tab：1 个候选、已禁用、「将设为主季」；
    - 主系列切到第二季后状态仍是「将设为主季」（初始为空）。
- `test/server/bangumi-merge-scope.test.ts` 新增 4 例：主/成员各写各的、成员主季必须是自己的季、未知系列与主系列 id 都拒绝、指针未变不重复写。
- `test/server/bangumi-season-scope.test.ts`、`test/web/bangumi-sync.test.ts`（含新增的成员主季计数）全部通过；双端类型检查通过。
- 未验证：真实写入后逐个打开成员系列的页头（需要真实同步落库；已用「预览字段 + apply 单测」覆盖数据链路）。
