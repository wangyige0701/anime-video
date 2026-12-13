# 图片哈希移到独立 worker（只处理 `.img` 读写）

- 日期：2026-12-13
- 模块：server
- 类型：优化

## 背景

图片命名改成内容哈希后，「算哈希」成了上传与封面下载的必经步骤。单张图最多 8MiB，主线程算一次只是几毫秒；但批量迁移或一次同步十几张时，连续的分块读盘 + `createHash` 会占住事件循环，接口响应与播放请求跟着抖。

## 改法

- 新增 `server/src/image-worker.mjs`：纯 ESM，只接受两类请求——`{ kind: 'buffer' }`（下载回来的图片缓冲）与 `{ kind: 'file', path }`（上传落位的 `.part`），分块 1MiB 读盘后返回 sha256 前 16 位。不碰库文件、视频、网络。
- 新增 `server/src/library/image-hash.ts`：懒启动 worker（`unref`，不拖住进程退出）、按 id 匹配请求/响应；入口缺失、启动失败、运行中退出、还有请求在等，都会把等待中的请求拒掉并**当场回落到主线程同实现**，之后本进程不再重试 worker。哈希只是命名，线程不可用不能让上传/下载失败。
- 入口路径两处：开发态 `server/src/image-worker.mjs`（tsx 直接加载），发布态 `dist/server/image-worker.js`（`server/vite.config.ts` 新增独立入口打包）。运行时按文件存在与否选路径。
- 接入点：`src/integrations/bangumi/images.ts` 的封面哈希、`src/upload/images.ts` 的上传会话哈希。两处原先分别内联了 `createHash`，删掉后统一走 worker。

## 验证

- 独立验证 worker 与主线程摘要一致：同一段字节 `f50097b957f54912`（`hashImageBuffer` 与 `hashBufferInline` 相同）。
- `test/server/bangumi-image-fetch.test.ts` 7 例通过（走的就是 `hashImageBuffer`，worker 在测试环境可用）。
- 服务端 `tsc --noEmit` 通过。
- 未验证：生产打包产物里的路径（`dist/server/image-worker.js`）尚未跑完整 `pnpm build`；回落分支只做了代码走读。发布态的入口定位随后发现问题并单独修正，见 [2026-12-13-image-worker-entry-path](2026-12-13-image-worker-entry-path.md)。
