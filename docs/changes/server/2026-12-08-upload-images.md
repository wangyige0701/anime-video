# P8③ 图片上传入库

## 背景

`kind=image` 的分片在 P8① 已能写进 `.img/.upload-*.part`，但没有「入库」这一步：文件在磁盘上，图集里没有引用。这一批补 `POST /series/:seriesId/images/upload`。

## 为什么不是 `complete`

视频与图片的「完成」语义不同：视频要登记成**集**（走扫描装配，`Series.updateSeries`），图片只往图集里追加**引用**（`.img/upload-<hash>.<ext>`）。放在同一个端点里会变成两个分支各自做一半，所以单独一条路径，`kind=image` 调视频的 `complete` 会明确返回 400 指向图片接口。

## 处理顺序（`server/src/upload/images.ts`）

| 步骤 | 失败语义 |
| --- | --- |
| 会话存在、`kind=image`、`session.seriesId` 与路径一致 | 记 `failed`，不动临时文件 |
| `.part` 大小 = 声明值 | 记 `failed`「还没传完」，**保留会话**（可续传） |
| `inspectImage()`：magic bytes + 宽高 + 像素上限 | 删临时文件 + 丢会话（坏文件重试无意义） |
| 内容 sha256 前 16 位命名 `.img/upload-<hash>.<ext>` | 同内容已存在则直接复用（幂等，不 409） |
| `rename` + `drop` 会话 | — |
| `series.addImages(created)` + `waitDataSave()` | — |

**单张失败只记 `failed`**，同批其它图片照常入库——与 Bangumi 图集下载同一套语义。返回的 `created` 顺序与 `uploadIds` 一致。

关键取舍：

- **会话才是目标**：路径上的 `seriesId` 只用来确认「确实是这个系列」。否则拿到别人的 `uploadId` 就能把图塞进任意系列。
- **只读 256KiB 头部**：PNG 的 IHDR、GIF 的逻辑屏描述符、WebP 的 VP8 头都在几十字节内，JPEG 的 SOF 通常 1KB 内；256KiB 给带大 EXIF 的相机图留余量，同时不必把 8MiB 全搬进内存。
- **按内容哈希命名**：同一张图重复上传落到同一个文件名，天然去重；第二次上传直接删临时文件复用，不会 409。
- **不做扫描装配**：`.img` 里的正式文件由 `filterImageRefs()` 统一校验（存在、在 `.img` 直接子层、扩展名白名单），`addImages()` 本身幂等且会过滤无效项。

## 验证

- `tsc`（服务端）通过。
- `pnpm exec vitest run server/test/library-create.test.ts`：**27 例**（新增 5 例）
  - 落位成 `.img/upload-<16位hex>.png` 并写进系列图集（断言 DTO 的绝对路径包含它）
  - 同一张图重复上传幂等：两次引用相同、磁盘只有一个 `upload-*` 文件
  - 内容不是图片 → `failed`「不是可识别的图片」，临时文件被删
  - 跨系列会话被拒（同根两个系列），同批另一张照常入库
  - 还没传完 → `failed`「还没传完」，临时文件保留
- HTTP 探测：`POST /series/<真实id>/images/upload` 传不存在的 `uploadId` 返回 `{ created: [], failed: [{ message: '上传会话不存在或已过期' }] }`，路由与失败语义正确。

## 已知限制

- 没有真实库的端到端冒烟：往真实系列写图会污染用户数据，所以只做了「不写盘」的路由探测；落位与引用写入由临时库用例覆盖。
- 不做图片压缩/转码，原样入库（与 Bangumi 下载一致）。
- 一次最多 20 张，与「新建季复用已有图片」的上限一致。
