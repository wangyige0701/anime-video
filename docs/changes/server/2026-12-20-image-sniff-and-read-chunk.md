# 图片嗅探改用 `file-type`，上传头部读取改用 `read-chunk`

- 日期：2026-12-20
- 模块：server
- 类型：重构

## 背景

本轮复查视频容器识别（`server/src/upload/container.ts`）时已经改成 `read-chunk` 读头部 + `file-type` 的 `fileTypeFromBuffer()`，但同一上传链路的图片部分还留着两处更早的自实现：

1. `server/src/integrations/bangumi/images.ts` 的 `sniffImageType()` 手写 jpg/png/webp/gif magic bytes；
2. `server/src/upload/images.ts` 的 `readHeader()` 手写 `fs.open()` + `handle.read()` 取前 256KiB。

历史记录 `2026-12-08-upload-path-hardening` 当时认为图片嗅探「判定内容相同，换库只会多一层异步」，但 `file-type` 现在已是服务端正式依赖，且视频与图片共用同一套内容嗅探可以少维护一份格式表；文件头部读取也已经引入 `read-chunk`，继续手写 `fs.open`/`read` 没有必要。

## 目标与取舍

- `sniffImageType()` 改用 `fileTypeFromBuffer()`，只映射白名单内的 `image/jpeg` → jpg、`image/png` / `image/apng` → png、`image/webp` → webp、`image/gif` → gif；APNG 仍是合法 PNG，沿用旧的按 png 接收行为；其它类型及嗅探异常返回 `null`。
- `inspectImage()` 随 `file-type` 改为 async，下载（`downloadSubjectImages` / `isReusable`）与上传落位（`finalizeImageUploads`）都 `await`；`Content-Type` 一致性、`image-size` 宽高与 `imageMaxPixels` 上限校验保持不变。
- `upload/images.ts` 用 `read-chunk` 的 `readChunk(path, { length: Math.min(actual, HEADER_BYTES) })` 读取头部，删除手写 `readHeader()`；不新增依赖，不修改 `file-type` / `read-chunk` 版本。
- `image-size` 仍保留：`file-type` 只判容器类型，不提供宽高。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server/src/integrations/bangumi/images.ts` | 删除手写 magic bytes；`sniffImageType()` / `inspectImage()` 改用 `fileTypeFromBuffer()` 并改为 async | 与视频容器共用成熟库，去掉重复格式表 |
| `server/src/upload/images.ts` | 删除 `readHeader()` 的 `fs.open`/`read`，改用 `read-chunk`；`inspectImage()` 增加 `await` | 头部读取交给成熟依赖，与 `container.ts` 一致 |
| `test/server/bangumi-image-download.test.ts` | 适配异步 `sniffImageType()` / `inspectImage()` | 锁定四类图片识别、错误页/短内容拒绝与校验失败语义 |
| `docs/modules/server/upload.md`、`docs/modules/server/bangumi-sync.md`、`server/AGENTS.md` | 更新图片嗅探与头部读取说明 | 与实现同步，防止改回手写实现 |

## 行为变化与兼容性

- 对内 API 由同步改为异步（`sniffImageType()`、`inspectImage()`），调用点一次改齐；HTTP 接口、错误文案、文件命名与白名单扩展名不变。
- 识别仍只接受 jpg / png / webp / gif（APNG 归 png），HTML 错误页、短文件、其它图片格式继续拒绝；`Content-Type` 与实际内容不一致时仍报「类型不一致」。
- 未引入新依赖，未改动依赖版本。

## 验证

- `pnpm exec vitest run test/server/bangumi-image-download.test.ts test/server/bangumi-image-fetch.test.ts test/server/video-container.test.ts test/web/last-source.test.ts`：33 项通过；
- `pnpm exec vitest run`：全量 169 个测试文件、1624 项通过；
- `pnpm --filter web type-check`、`pnpm --filter web build-only`、`pnpm --filter server build`、`node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs` 通过。

## 关联文档

- `docs/modules/server/upload.md`
- `docs/modules/server/bangumi-sync.md`
- `server/AGENTS.md`
- 前序记录：`docs/changes/server/2026-12-20-video-container-buffer.md`、`docs/changes/server/2026-12-08-upload-path-hardening.md`
