# P8② 上传落位：容器校验与集登记

## 背景

P8① 只把字节写进 `.part`，传完的文件不会变成集。这一批补「完成」这一段：校验、改名、装配。

## 改动

### 1. 容器签名（`server/src/upload/container.ts`）

只读**前 16 字节**判四种容器，与 `allowedVideoExtensions` 严格对应：

| 容器 | 判据 | 扩展名 |
| --- | --- | --- |
| `mp4` | 偏移 4–8 是 `ftyp` | `.mp4` `.m4v` `.mov` |
| `matroska` | `1A 45 DF A3`（EBML） | `.mkv` `.webm` |
| `flv` | 开头 `FLV` | `.flv` |
| `avi` | 开头 `RIFF` 且偏移 8–12 是 `AVI ` | `.avi` |

`detectVideoContainer()` 是纯函数（喂字节即可测），I/O 只有 `readHeader()` 一处。

**不用 `fs.readFile` 读头**：那会把整个文件读进内存，4GB 视频直接撑爆堆；用 `FileHandle.read(buf, 0, 16, 0)`。也不跑 ffprobe：发生在请求里，几十秒的等待换不来更多信息——这里只要挡住「改了扩展名的 txt」。

### 2. 落位（`server/src/upload/complete.ts`）

顺序固定为**先验证、再改名、最后装配**：

1. 体积：`实际 != size` → 400「还没传完」，**保留 `.part`**（可续传）
2. 扩展名：不在白名单 → 400，删 `.part` + 丢会话
3. 容器：认不出 → 400，删 `.part` + 丢会话
4. 同名：目标已存在 → **409**，不自动改名，**保留 `.part`**（删掉同名文件后可重试）
5. `rename` → 季目录下的正式文件名
6. `Series.updateSeries(seriesId)` 只刷新该系列，再按绝对路径取回 `episodeId`

前 4 步任何一步失败，磁盘上都只有一个点开头的临时文件，库与已有集不受影响。第 6 步失败返回 500 但**不回滚删文件**：删掉一个完整传完的视频比让用户点一次刷新糟得多。

### 3. 会话记录 `seriesId` / `seasonId`

`UploadSession` 新增 `seriesId`（必填）与 `seasonId`（仅 video）。落位后要用它装配，不能靠「从 targetDir 反推」——图片也挂在系列上，反推在 `.img` 场景下会拿到错的东西。

### 4. 控制器

新增 `POST /upload/sessions/:uploadId/complete`；`kind=image` 调它返回 400 并指向图片接口。目标解析函数改成返回 `{ dir, seriesId }`，创建会话时就把 `seriesId` 记进会话。

## 验证

- `tsc`（服务端）通过。
- `pnpm exec vitest run server/test/library-create.test.ts`：**22 例**（新增 5 例）
  - 正常落位：文件进季目录、`.part` 消失、`Episode.getAllEpisodes` 能取到该集
  - 容器不认（文本内容）→ 400，`.part` 与会话都被清掉
  - 同名 → 409，原文件内容未变、`.part` 保留
  - 未传完 → 400，`.part` 保留
  - 扩展名不在白名单（`.txt`）→ 400，`.part` 被删
- HTTP 路由探测：`POST /upload/sessions/nope/complete` 返回「上传会话不存在」（业务 404，说明路由已注册）。

## 已知限制

- 落位后不清理空季目录、不自动刷新前端——由调用方（P8④ 对话框）决定何时刷新详情。
- 不校验编码/码率/时长，只到容器级。真要判「能不能播」，得在落位后交给播放器，而不是在请求里等 ffprobe。
- 换源（P8b）会复用 `container.ts` 与落位流程，但它走 `idmap` 迁移而不是新增集，所以 `complete.ts` 不为它预留分支——到时候单独一条路径更清楚。
