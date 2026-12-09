# 字幕组名以站点为准：番剧页映射

## 背景

用户对比发现：蜜柑番剧页的「字幕组列表」是 `生肉/不明字幕 / ANi / Kirara Fantasia / LoliHouse / 三明治摆烂组`，而抽屉里的 tab 是 `ANi / 黑ネズミたち / 三明治摆烂组 / 三明治摆烂组&LoliHouse / 未标注字幕组`——**条目是同一批（79 条），组名对不上**。

排查真实页面（`/Home/Bangumi/4058`，2026-12）：

| 站点组名                 | 该组条目的标题前缀         | 条数 |
| ------------------------ | -------------------------- | ---- |
| `生肉/不明字幕`（202）   | **无前缀**                 | 11   |
| `ANi`（583）             | `[ANi]`                    | 10   |
| `Kirara Fantasia`（615） | `[黒ネズミたち]`           | 29   |
| `LoliHouse`（370）       | `[三明治摆烂组&LoliHouse]` | 9    |
| `三明治摆烂组`（1208）   | `[三明治摆烂组]`           | 20   |

两个根因：

1. **发布者前缀 ≠ 站点组名**：615 组在站点上叫「Kirara Fantasia」，但发布者把标题写成 `[黒ネズミたち]`（改名后站点关联没跟着改）。我们按前缀分组，就显示了站点上找不到的组名。
2. **合作发布被拆开**：`[三明治摆烂组&LoliHouse]` 在站点上归到 `LoliHouse` 组，我们按前缀拆分出一个独立 tab。

另外 `subgroupid` 的组 RSS 验证了两件事：全量 `RSS/Bangumi` 79 条 = 5 个组 RSS 的**精确并集、无重复**；页面每组只渲染最新 15 条（「显示更多」异步加载），**不能**用页面条目替代 RSS。

## 改动

### 1. 新增番剧页解析（`server/src/integrations/mikan/groups.ts`）

- 解析左侧字幕组列表：`<a class="subgroup-name subgroup-<id>">名称</a>` → `{ id, name }`，顺序即站点顺序。
- 解析每个组的条目区块（`<div class="subgroup-text" id="<id>">`）里的标题前缀，建立「前缀 → 组」的映射；空串是合法键（生肉/不明字幕）。
- 按 `baseUrl|bangumiId` 缓存 10 分钟（最多 100 条），失败/空结果**不缓存**。
- 番剧页约 293 KB，体积上限 1 MB；解析失败返回空数组，调用方降级。

### 2. 搜索合并组名（`search.ts`）

- 拿到 `bangumiId` 后，番剧 RSS 与番剧页**并行**请求，再用 `applyGroups()` 给每条补 `subgroupId` / `subgroupName`。
- 映射不到的前缀保留 `groupName`，不丢条目；番剧 RSS 失败时**不返回 `bangumiId`**（否则 `scopes` 会谎称「已补全」）。
- 返回值新增 `groups: [{ id, name }]`，前端用来排 tab。

### 3. 前端

- `groupKeyOf()` 优先 `subgroupName`；`groupSourceItems(items, siteOrder)` 按站点顺序排 tab，列表外的组按条目数排、未标注垫底。
- 「上次来源」字段从 `publishGroupId` 改为 `subgroupId`（站点组 id）并记站点组名；旧记录读取时忽略（两套 id 体系对不上，宁可不显示角标）。

### 4. 夹具与测试

- 新增 `test/server/fixtures/mikan-bangumi-page.html`（真实番剧页裁剪：5 个组 + 每组 2 条）。
- 新增 `test/server/mikan-groups.test.ts`（4 例）：顺序、实体解码、空前缀键、615 组名与前缀不一致、非番剧页返回空。
- `mikan-search.test.ts` 补 2 例：组名映射（黒ネズミたち → Kirara Fantasia）、映射不到时保留前缀；`source-list.test.ts` 补 2 例：站点名优先、站点顺序排序。
- 用例间要清 `clearMikanGroupsCache()` 与 `clearMikanResolveCache()`（模块级缓存会跨用例泄漏）。

## 验证

- **真实网络**（`searchMikan('乱世千金')`）：`items` 79 条全部映射成功，按组统计 `Kirara Fantasia 29 / 三明治摆烂组 20 / 生肉/不明字幕 11 / ANi 10 / LoliHouse 9`，与站点字幕组列表逐项一致。
- **UI**（假上游 = 上面这份真实 JSON，Edge 1440×1000）：tab 依次为 `生肉/不明字幕 11 / ANi 10 / Kirara Fantasia 29 / LoliHouse 9 / 三明治摆烂组 20`，切 tab 列表随之切换（11 → 10），无页面错误。
- 全量 136 文件 / 1294 例通过；`web type-check`、server `tsc`、`oxfmt --check`、`check-vue-tags` 全过。
