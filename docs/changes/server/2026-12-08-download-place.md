# P10③：下载完成后入库（新增集 / 换源）

日期：2026-12-08
类型：功能

## 背景

P10 的第三批：把下载器下好的文件变成季里的一集。刷新采样到 `completed` 时顺手落位，同时提供两个手动入口（标记完成后入库、单纯重试入库）。

## 做了什么

**落位**（`server/src/downloads/place.ts`）

- 找文件：递归 3 层、跳过点开头、扩展名白名单、`mtime > 任务创建时间 − 5 分钟`，候选取最大。判据是「刚出现的」而不是「目录里最大的」——季目录本来就有别的集。
- 容器签名用 `file-type` 再验一次；文件名走 `normalizeEntryName()`。
- `ingest`：重名加 `-2`，同卷 `rename` / 跨卷 `copy → 校验大小 → 删源`；**源即目标时不搬也不判冲突**。
- `replace`：复用上传那套换源，返回的 `idMapPatch` 存进任务。
- 成功 `state=done` + `placedEpisodeId`；失败**停在 `completed`** + `message: 入库失败：…`，可点「入库」重试。
- 落位串行锁：同时只允许一个任务做 rename / 跨盘拷贝。

**换源逻辑抽出复用**（`server/src/upload/replace.ts`）

- 新增 `replaceEpisodeWithFile(input, log)`：接受任意已校验的源文件，上传与下载共用同一段 id 迁移逻辑；
- `replaceVideoSource(session)` 变成薄封装（校验 `.part` → 调用 → 丢会话）；
- `resolveTargetName()` 增加 `sourcePath` 参数并导出：下载器把文件下在季目录里时，它自己占着一个名字，不排除掉会让每次落位都多出 `-2`；
- 导出 `moveIntoPlace()` / `findEpisodeByPath()` 供落位复用。

**接口**（`server/controller/DownloadController.ts`）

- 新增 `POST /data/downloads/:taskId/place`（重试入库）；
- `POST /:taskId/complete` 标记完成后顺手入库，失败只写进任务的 `message`，不把「下载完成」变成一次失败响应；
- `refresh` 采样到 `completed` 时自动落位，落位失败进 `failures` 而不中断其它任务。

## 验证

- `test/server/downloads.test.ts` 新增 4 例：新增集自动入库（含 `mikan:<infohash>` 来源、文件名不被加 `-2`）、找不到文件时停在 `completed`、容器不认时拒绝且不删文件、换源后旧文件进回收站且 `idMapPatch` 可查；
- 既有 5 例上传换源用例（`server/test/library-create.test.ts`）在重构后全绿；
- 全量 **131 文件 / 1240 例通过**；`tsc` 通过。

## 未验证

- 真实 qBittorrent 下载完成后落位（需要真下载器 + 真实种子）。用 `fs.writeFile` 模拟「下载器把文件放进季目录」，覆盖的是落位逻辑，不是下载行为本身。
- 跨盘（`EXDEV`）路径没有实测：本机只有一个可写盘，`copy → 校验 → 删源` 只过了代码路径。
