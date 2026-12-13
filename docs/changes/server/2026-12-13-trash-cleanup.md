# 回收站：目录隐藏 + 列出与清理接口

## 背景

换源（上传换源 / 用季目录里已有文件换源）把旧片源移到 `<库根>/.trash/episodes/<yyyyMMddHHmmss>-<原文件名>` 之后就不再有出口：没有接口列出、没有 CLI、设置页也没有入口。代码注释里写着「不删除，删是用户的决定」，但用户没有任何手段做出这个决定——只能去资源管理器翻一个连隐藏属性都没有的点目录。

真实库上已经有 409.6 MB 这样的旧片源留在 `E:\动画\.trash`。

## 改动

**目录隐藏**

- `paths.ts` 新增 `ensureTrashDir(root)`：建 `.trash/episodes` 并 `ensureHidden(.trash)`，与 `.data` / `.img` 同一套（Windows `attrib +h`，其它平台目录名自带点前缀）。
- `upload/replace.ts` 的 `moveToTrash()` 改用它：换源落位那一刻目录就带上属性，不依赖后续任何一次访问。
- 老库补属性：`readTrashFiles()` 发现目录存在就 `ensureHidden()`（幂等，进程内缓存，一次进程只起一次 `attrib`）。

**接口**（`server/src/library/trash.ts` + `LibraryController`）

| 路由                                      | 作用                                                                    | 权限                                                |
| ----------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------- |
| `GET /data/library/trash`                 | 按库根列出 `.trash/episodes` 第一层的文件名、大小、时间；只含有内容的根 | `@AdminOnly()`                                      |
| `DELETE /data/library/trash?root=&names=` | 删指定文件名（`names` 可重复），缺省 = 清空该根（目录保留）             | `@AdminOnly()` + `localOnly()` 的 `DELETE /data/**` |

**为什么参数走查询串而不是请求体**：`koa-body` 默认只解析 POST / PUT / PATCH，`DELETE` 的 `ctx.request.body` 永远是 `undefined`——第一版把参数放在 body 里，校验层直接回 400（实测「Invalid input: expected object, received undefined」）。为这一个接口把 `DELETE` 加进全局 `parsedMethods` 也能跑通，但那会改变所有 DELETE 请求的解析行为；改成查询串后只影响这一条路由。文件名可能含空格、中文、`#`/`&`，前端统一用 `URLSearchParams` 编码，批量按 20 个一批（URL 有长度上限）。

边界：

- 库根必须是配置过的根（`path.resolve` 比较，不用 realpath——网络盘临时不可达不该变成 500）。
- 文件名必须是纯 basename：`../x`、`sub/x`、`.`、`..`、空串一律 400，不给路径穿越留口子。
- 只删第一层的**普通文件**：子目录与链接跳过（用户可能自己往回收站里塞东西，不该被「清空」连坐）。
- 删除幂等：文件已经不在就 `deleted: 0`，不报错。
- `deleteTrash()` 结束时再 `ensureHidden()` 一次：删完文件目录还在，属性不能丢。

## 验证

- 新增 `test/server/library-trash.test.ts` 10 例：空回收站、按根列出与排序、子目录不计入、指定删除、清空该根、重复清理幂等、非配置根拒绝、5 种非法文件名拒绝、子目录/链接不被删、隐藏目录可重复创建。`replace-local` 4 例同时回归（换源落位改走 `ensureTrashDir`）。
- 真实库：`E:\动画\.trash` 原本 `Attributes: DirectoryName`（**没有** Hidden），调用一次 `GET /data/library/trash` 后变成 `Hidden, Directory`；接口返回 1 个文件 / 409.6 MB，与磁盘一致。
- **没有删那条真实记录**：409.6 MB 是用户自己的旧片源，删除应由用户在界面上决定。

## 边界

不做「恢复」：把文件搬回季目录会让集 id 再变一次，播放进度、历史、收藏又得重映射一轮。要留就先从资源管理器复制出去。
