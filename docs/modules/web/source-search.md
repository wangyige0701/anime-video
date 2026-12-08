# 从网络获取（蜜柑搜索）

给某一季补一集的第二条路径：按季标题搜蜜柑，选一条资源，复制磁力或交给系统里的 BT 客户端。
入口与上传同一个「新增」下拉（`DetailSeason` 季标题行，`useEditable()` 同档）。

服务端契约见 [docs/modules/server/download-source.md](../server/download-source.md)。

## 入口与容器

- 季标题行的「新增」是 `el-dropdown`：**上传本地文件**（`UploadVideoDialog`）与**从网络获取**
  （`SourceSearchDrawer`）。两条路径都落在这一季上，入口只保留一个——每季挂两个按钮会把标题行变成工具条。
- 抽屉用 `openDrawer()`（720px、`rtl`、点遮罩不关闭），与新建系列/新建季同一套容器与关闭语义。
  目标季由调用方给死（`seasonId` / `seasonTitle`），抽屉里**不提供换季**：换季是另一个动作（重新打开）。

## 流程

1. 打开即按季标题搜一次（`searchSeasonSource()`），关键词可改、回车或点「搜索」重搜。
2. 结果按**字幕组**分组：条目多的组在前，「未标注字幕组」永远排最后；组内按集号降序，
   没有集号时按发布时间降序。分组与排序在 `utils/sourceList.ts`（纯函数，有单测）。
3. 每行显示集号（`EP 08` / `合集 / 其它`）、标题、约体积、发布时间，以及两个动作：
    - **复制磁力**：`resolveSource(hash)` → `copyText()`，成功后提示；`source: 'hash'` 时提示
      「未取到 tracker，可能影响速度」。
    - **迅雷下载**：解析后点一个隐藏 `<a href="magnet:…">`，由**系统协议处理器**决定打开谁。
      服务端不 `spawn` 任何程序，前端也不假定装了迅雷。
4. 解析成功后把字幕组记进本机「上次来源」（见下）。

## 磁力是「点击时才解析」的

列表接口只给 hash 与条目页链接，不含磁力。点动作时才 `POST /data/sources/resolve`，
拿到含 tracker 的完整磁力；服务端按 hash 缓存 10 分钟，同一条重复点不会重复抓页。
两个动作共用一个「正在解析」状态：解析期间该行的两个按钮都禁用，避免连点产生并行请求。

## 上次来源

- 存 `settings` 表（`persistent`，不按容量淘汰），键 `download.source.<seriesId>`：
  `{ publishGroupId, groupName, providerId, baseUrl, updatedAt }`。
- **按系列**存，不按季：同一部动画的不同季通常追同一个字幕组，按季存会让提示在换季时消失。
- `publishGroupId` 来自条目页的 `/Home/PublishGroup/<id>`（比标题里的 `[组名]` 稳定）；
  取不到时用列表标题的前缀兜底并把 id 留空。
- 只记录「最近一次用过哪个组」，不做偏好排序、不自动选择——选择权始终在用户。
- 存储实现在 `utils/lastSource.ts`，脏记录逐字段兜底（读不到就当没有）。

## 剪贴板

`utils/clipboard.ts` 的 `copyText()`：优先 `navigator.clipboard`，失败回退
`textarea + execCommand`（局域网 http 打开页面时不是安全上下文，前者可能不可用）。
两条路都失败才抛错，由抽屉提示「请手动复制」——不要静默当作成功。

## 已知边界

- 站点一次最多返回 100 条，没有分页；文案要如实写「换个关键词才能看到更多」。
- 只做「产出磁力」：**不落库、不建集**。真正的下载与落位是 P10（下载引擎）或换源流程。
- 合集条目的体积是总大小，所以文案是「约 X GB」。
