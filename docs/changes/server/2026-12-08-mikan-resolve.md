# P9③ 磁力解析：条目页 → 磁力 + 字幕组（10 分钟缓存与回落）

- 日期：2026-12-08
- 模块：server
- 类型：功能
- 涉及模块：server（`integrations/mikan/resolve.ts`、`SourceController`）

## 背景

RSS 里没有磁力，只有条目页链接。要拿到**含 tracker 的完整磁力**只能抓一次条目页
（`/Home/Episode/<hash>`）；用户点「复制磁力 / 迅雷下载」时才做，结果按 hash 缓存 10 分钟，
同一集重复点击不重复抓页。页面里同时有字幕组的 `PublishGroup` id，是「上次来源」记录要存的值。

## 目标与取舍

- **只取两处**：`a[href^="magnet:"]` 与 `/Home/PublishGroup/<id>`。不解析整页结构，站点改版时改动面最小。
- **磁力的 btih 必须等于请求的 hash**：页面里有推荐位与广告位，取到别的资源的磁力比取不到更糟。
- **实体必须先解码**：页面是 `href="magnet:?…&amp;tr=…"`，不解码时第一个 tracker 之后的参数全被拼坏。
- **回退比报错好**：页面非 200、超时、解析不到磁力时返回 `magnet:?xt=urn:btih:<hash>`
  （`source: 'hash'`，无 tracker、依赖 DHT），「复制磁力」仍然可用；**回退结果不缓存**，
  网络恢复后能重新拿到 tracker。
- **不缓存失败**、**不把 HTML 回传**、**不落盘**：解析结果只是一个字符串与两个字段。

## 涉及文件

| 文件                                                                           | 改动                                                                                                       |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `server/src/integrations/mikan/resolve.ts`                                     | 新增：`resolveMikanSource()`、`parseMikanEpisodePage()`、`isValidMagnet()`、10 分钟 LRU 缓存与回落         |
| `server/controller/SourceController.ts`                                        | 新增 `POST /data/sources/resolve`（`sourceResolveSchema` 校验 + `sourceSearch` 限流 + 日志只记 hash 前缀） |
| `test/server/mikan-resolve.test.ts`、`test/server/fixtures/mikan-episode.html` | 解析、缓存、回落用例                                                                                       |

## 实现要点

- 缓存键 `baseUrl|hash`：切到另一个镜像后旧域名的结果不该命中。容量 200，命中时把条目移到队尾
  （Map 插入顺序即淘汰顺序）。
- `isValidMagnet()` 只认 `magnet:?xt=urn:btih:<40 hex>` 开头，后面允许 `&` 参数；长度上限 4 KB。
- 字幕组名称解码实体后截 60 字；id 不是数字或名称为空时不给 `publishGroup`，前端据此隐藏「上次来源」。
- 端点日志记 `hash` 前 8 位、`source`、`publishGroupId`——完整磁力含十几个 tracker，不进日志。
- 限流复用 `sourceSearch` 桶（40 次 / 10 分钟）：搜索与解析都是「一次点击一次出网」，
  合并计数更贴近真实使用，也避免为同一件事维护两套上限。

## 行为变化

- 新接口 `POST /data/sources/resolve`：`{ providerId: 'mikan', hash }` →
  `{ hash, source: 'page' | 'hash', magnet, publishGroup? }`。
- 入参**不接受 URL**，地址由服务端按白名单拼；hash 非 40 位 hex 直接 400。

## 验证

- `test/server/mikan-resolve.test.ts`（9 例）：命中目标磁力并跳过推荐位、实体解码、
  字幕组解析、无目标磁力时不硬塞、非法磁力拒绝、`source=page` 与缓存只抓一次、404 回落、
  抛错回落、回退结果不缓存（第二次能重新拿到 tracker）。
- 真实网络冒烟：`resolveMikanSource('7bfe1076…')` → `source=page`、
  `publishGroup={id:338,name:'NC-Raws'}`、磁力 554 字符含 **10 个 tracker**。
- `tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- **未验证**：站点改版后的选择器变化；`magnet` 长度上限（4 KB）在 tracker 更多的资源上是否够用
  （当前实测 554 字符，余量充足）。

## 未做（下一批）

- 前端「新增视频」抽屉：搜索、按字幕组分组、复制磁力、迅雷唤起、上次来源记录。
