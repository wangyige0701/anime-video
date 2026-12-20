# 从蜜柑获取（字幕组搜索）

给某一季补一集的第二条路径：按季标题搜蜜柑，选一条资源，复制磁力或交给系统里的 BT 客户端。
入口与上传同一个「新增」下拉（`DetailSeason` 季标题行，`useEditable()` 同档）。

**标题必须写数据源**：抽屉叫「从蜜柑获取 / 从蜜柑更换片源」，正文再补一行「数据源 · 域名 ·
覆盖范围」。只写「从网络获取」等于什么都没说——用户不知道这批条目是谁给的、是不是全部字幕组。

服务端契约见 [docs/modules/server/download-source.md](../server/download-source.md)。

## 入口与容器

- 季标题行的「新增」是 `el-dropdown`：**上传本地文件**（`UploadVideoDialog`）与**从蜜柑获取**
  （`SourceSearchDrawer`）。两条路径都落在这一季上，入口只保留一个——每季挂两个按钮会把标题行变成工具条。
- 抽屉用 `openDrawer()`（720px、`rtl`、点遮罩不关闭），与新建系列/新建季同一套容器与关闭语义。
  目标季由调用方给死（`seasonId` / `seasonTitle`），抽屉里**不提供换季**：换季是另一个动作（重新打开）。
- 结果列表是「占满剩余高度」的滚动区：外层 `el-scrollbar.result`（`flex: 1 1 auto; height: auto; min-height: 0`），
  内容包在 `.result-body`（列布局 + 8px 右内边距给覆盖式滑块让位）。**不要改回原生 `overflow-y: auto`**：
  Windows 上那是带箭头的灰轨道，与深色抽屉完全不搭；也不用 `max-height`——搜索框与页脚都是固定段，
  高度该由 flex 决出来。

## 字幕组 tab 与「记忆」

- 结果按字幕组分 **tab**（胶囊：名字 + 组内条数），不是把整站条目排成一长串，也不是折叠面板：
  用户找的是「我追的那个组的最新一集」，tab 一次点击就到。
- **记忆的那个组排最前、默认选中，并带「上次」角标**，但它是排序不是过滤——其它组照样能点开，
  谁也不隐藏。用户明确要求过：「记忆字幕组，但不是只显示一个」。
- 组名与顺序都**以站点为准**：服务端用 `parse5` 读番剧页字幕组列表（`groups`），再按
  `/RSS/Bangumi?bangumiId=<id>&subgroupid=<组id>` 拉每组条目并直接标上 `subgroupId` / `subgroupName`；
  前端用 `groupSourceItems(items, siteOrder)` 按站点顺序排 tab。**不要**用发布者写在标题里的前缀
  当组名或反推归属——实测站点的「Kirara Fantasia」组下全是 `[黒ネズミたち]` 的条目；缺左括号的
  第 43 集、无前缀的 `EP27 v2` 版本也只有按组 RSS 的结构化归属才准确。
- 记忆来源是 `utils/lastSource.ts`（`settings` 表、按**系列**存），记的是站点的
  `subgroupId` + `subgroupName`（`rememberableGroup()`）：有站点组映射时只认条目的
  `subgroupId` / `subgroupName`，**不把发布者前缀或 `PublishGroup.name` 写成站点组名**；
  站点组列表可用但条目没映射时宁可不记；只有整组降级（番剧页取不到、按前缀分组）才退回前缀
  作临时记忆。id 对不上时退回按组名匹配。旧记录里的 `publishGroupId` 是发布组 id（另一套体系），
  读取时忽略。
- **旧记录自愈**：打开抽屉与每次搜索成功后调用 `reconcileLastSource(record, items, groups)`（`reconcileRememberedSource()`）：
  旧版把发布者前缀写成 `groupName` 的记录（如 `黒ネズミたち`）按本次条目的前缀 → 站点组映射改成
  `{ subgroupId: '615', groupName: 'Kirara Fantasia' }` 并写回；站点改组名或记录缺 id 时按 id / 名字补齐。
  `groups` 传本次搜索返回的站点字幕组列表（`{ id, name }`），这样该组当前没有条目（按组 RSS 失败或
  没有新条目）时仍能按站点组名校正旧记录；条目只有组名、缺 id 时不会被提前返回挡住，继续从站点组列表补 id。
  校正后用户没手动点过 tab 时把默认选中让给记忆的组（`preferRememberedGroup()`）。
- 重搜后选中项跟随结果集：选中的组还在就留着（用户正看它），不在了回到第一个；
  记忆到得比首屏结果晚时，只要用户还没手动点过 tab，就把它让回默认选中（`pickedByUser`）。
- 切 tab 时列表回到顶部（`resultRef.setScrollTop(0)`）：否则看到的是上一组滚到一半的位置。
- 服务端没补全成功时（`scopes` 里没有 `bangumi`），正文如实写「仅关键词命中，站点单次最多 100 条」，
  **不要**写成「全部字幕组」；番剧页或按组 RSS 取不到时条目缺 `subgroupId` / `subgroupName`，tab 退回
  按标题前缀分组，数量可能比站点多一个（合作发布）。

## 流程

1. 打开即按季标题搜一次（`searchSeasonSource()`），关键词可改、回车或点「搜索」重搜。
2. 结果按**字幕组**分组并切成 tab：先按站点的字幕组顺序（服务端 `groups`），
   记忆里的组再提到最前；映射不到的组按条目数降序，「未标注字幕组」永远排最后；
   组内按集号降序，没有集号时按发布时间降序。分组与排序在 `utils/sourceList.ts`
   （`groupSourceItems()` / `orderGroupsByPreferred()`，纯函数，有单测）。
3. 每行显示集号（`EP 08` / `合集 / 其它`）、标题、约体积、发布时间，以及两到三个动作：
    - **复制磁力**：`resolveSource(hash)` → `copyText()`，成功后提示；`source: 'hash'` 时提示
      「未取到 tracker，可能影响速度」。
    - **迅雷下载**：解析后点一个隐藏 `<a href="magnet:…">`，由**系统协议处理器**决定打开谁。
      服务端不 `spawn` 任何程序，前端也不假定装了迅雷。
      **它不建任务、不跟踪进度**：外部客户端下完不会出现在「本季下载」里。换源场景要在
      抽屉里常驻一条后续说明（`.follow-up`），并在点击后提示「下完放进季目录 → 该集
      『更多 → 用本季已有文件换源』」，否则用户会以为应用会自动接管（真实反馈过）。
    - **交给下载器**：只在配置了 qBittorrent / aria2 时渲染（状态来自 `GET /data/downloads` 的
      `engine.configured`）。解析出磁力后连同 `seasonId`（换源时还有 `episodeId`）提交任务。
4. 解析成功后把字幕组记进本机「上次来源」（见下）。

## 磁力是「点击时才解析」的

列表接口只给 hash 与条目页链接，不含磁力。点动作时才 `POST /data/sources/resolve`，
拿到含 tracker 的完整磁力；服务端按 hash 缓存 10 分钟，同一条重复点不会重复抓页。
两个动作共用一个「正在解析」状态：解析期间该行的两个按钮都禁用，避免连点产生并行请求。

## 上次来源

- 存 `settings` 表（`persistent`，不按容量淘汰），键 `download.source.<seriesId>`：
  `{ subgroupId, groupName, providerId, baseUrl, updatedAt }`。
- **按系列**存，不按季：同一部动画的不同季通常追同一个字幕组，按季存会让提示在换季时消失。
- `subgroupId` 是站点「番剧-字幕组」id（番剧页锚点，如 `615`），`groupName` 是站点的显示名。
  **不是**条目页的 `PublishGroup` id（那是发布组，另一套体系，如 `392`）。
- 取值走 `rememberableGroup()`：条目有站点组映射（`subgroupId` / `subgroupName`）时**只认这两个
  字段**；站点组列表可用但条目没映射时不记（不把发布者前缀或解析接口的 `publishGroup.name`
  写成站点组名）；只有整组降级到按标题前缀分组（`siteMapped === false`）时才临时记前缀，等下次
  成功搜索由 `reconcileLastSource()` 按条目的前缀 → 站点组纠正。
- 旧脏记录自愈：打开抽屉与搜索成功后调用 `reconcileLastSource()`，按 id 对齐站点当前组名、补缺的
  id，或把旧的前缀记录（如 `黒ネズミたち`）纠正为 `{ subgroupId: '615', groupName: 'Kirara Fantasia' }`。
- 只记录「最近一次用过哪个组」；它只影响 tab 的排序与默认选中，**不做过滤、不自动选中别名**——
  选择权始终在用户。
- 存储实现在 `utils/lastSource.ts`，脏记录逐字段兜底（读不到就当没有）。

## 剪贴板

`utils/clipboard.ts` 的 `copyText()`：优先 `navigator.clipboard`，失败回退
`textarea + execCommand`（局域网 http 打开页面时不是安全上下文，前者可能不可用）。
两条路都失败才抛错，由抽屉提示「请手动复制」——不要静默当作成功。

## 下载任务与手动刷新

配了下载器时，抽屉里多一块「本季下载」（`tasks` 只保留当前季），每条任务一行：标题、状态、进度条、动作。

**进度不会自己动**：服务端没有后台轮询，数字只在点「刷新进度」时更新一次
（`POST /data/downloads/refresh`）。刷新时下载完成的任务会**顺手入库**，所以刷新完要重拉列表。

- `completed` → 显示「下载完成，待入库」+「入库」按钮（落位失败时的重试入口）；
- `error` → 显示原因 + 「重试」（每个任务只允许一次）与「取消」；
- `done` → 「已入库」，可移除记录。

入库成功后通过 `onTaskPlaced` 通知详情页：新增集重取系列；换源带回 `idMapPatch`，
详情页立刻 `applyIdMap()` 并关掉正在播的旧集。通知按 taskId 去重——SSE 帧与手动入库都会触发。

`subscribeDownloadProgress()` 订阅 `download.progress`，只用来**合并**服务端推来的快照
（自动落位、其它窗口的操作），不要把它当实时进度条。

## 从网络换源

集卡片的「更多」菜单里有「从蜜柑更换片源」：同一个抽屉，多传 `replaceEpisodeId`，
提交的任务 `kind=replace`。下完后走换源落位（旧文件进 `.trash/episodes/`、id 迁移）。

这是 P8b 留白的那条分支——本地换源走上传对话框，网络换源走这里。

## 用本季已有文件换源

同一个「更多」菜单的第三项（`replace-local`）：选一个**已经在季目录里的文件**，把它指定成
这一集的新片源。它解决的正是「迅雷下载不进任务表」那一类场景——文件已经躺在季目录里、
详情页只多出一集，重新上传等于再拷一份。

- 面板是 `ReplaceSourceDialog`（只选不搬），候选是 `season.episodes` 里除目标集之外的文件；
  **默认不选中**，没选中时「替换」按钮禁用——误点会把不相干的集换掉。
- 服务端只收文件名，校验「季目录第一层 + 扩展名 + 容器签名 + 不是自己」，然后复用上传那套
  换源：旧文件进 `.trash/episodes/`、id 迁移、`title` / `sort` / `kind` 保留。
- 成功后与上传换源走同一条收尾：`result.replace` → 立刻 `applyIdMap()` 再重取系列。
- 鉴权与上传同档：入口在 `useEditable()` 的菜单里，服务端由 `localOnly()` 按
  `POST /data/**` 拦截，手机与只读设备一律 403。

## 已知边界

- 站点**每个** RSS 请求最多返回 100 条（按组 RSS 同样），没有分页；全局番剧 RSS 实测可返回 400+ 条。
  服务端最多按前 16 个字幕组补全归属，超出的组与失败的组不标注、退回前缀展示；文案不要承诺「全部」。
- 关键词命中与番剧补全可能给出同一部动画的不同季条目（番剧 id 是「这一季」的话不会），
  界面上按字幕组分 tab 已经能分清组，不额外加季过滤。
- 配置了下载器才会出现「交给下载器」；没配时只有「复制磁力 / 迅雷下载」，按钮**不渲染**而不是点了报错。
- **迅雷这条路径不产生任何任务与记录**：应用不知道下载进度、也不知道文件落在哪。下完只能
  手动放进季目录再走「用本季已有文件换源」（换源）或刷新详情页（补集）；需要全自动就配
  下载引擎走「交给下载器」。
- 合集条目的体积是总大小，所以文案是「约 X GB」。
