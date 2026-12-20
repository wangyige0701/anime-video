# 替换片源容器校验改用头部缓冲识别，修复生产包合法 MP4 被拒

- 日期：2026-12-20
- 模块：server
- 类型：修复

## 背景

替换片源时报「文件内容不是可识别的视频容器（支持 MP4/M4V/MOV、MKV/WebM、FLV、AVI）」，但目标文件确实是 MP4。排查生产包 `D:/动画管理服务/server/chunks/…`：`file-type` v22 的 `fileTypeFromFile()` 内部动态 `import("strtok3")`，打包产物未内联该动态导入；生产部署目录没有 `node_modules`，运行时 `ERR_MODULE_NOT_FOUND` 又被 `detectVideoContainer()` 的 `try/catch` 吞成 `null`，于是所有合法视频都被判容器非法（请求 400，耗时仅 4ms）。

## 目标与取舍

- `detectVideoContainer()` 用 `read-chunk`（上游 README 针对「只取文件开头一段」的推荐用法）读取头部 **4100 字节**（与 `file-type` 探测上限一致），再交给 `fileTypeFromBuffer()` 判定；读取交给成熟依赖，不再手写 `fs.open()`/`read()`；只依赖静态打包进 bundle 的 `strtok3/core`，不把整个视频读进内存；
- 归档根因：`file-type` v22 的 `fromFile` 通过 `importAtRuntime('strtok3')`（带 `@vite-ignore` / `webpackIgnore`）特意绕开打包器内联，Node 专用分支在纯 bundle 生产目录不可用；`fileTypeFromBuffer()` 路径不触发该动态导入；
- 保留白名单 MIME 映射与失败返回 `null` 的语义；`read-chunk` 内部负责关闭文件句柄。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server/src/upload/container.ts` | 用 `read-chunk` 读头部 + `fileTypeFromBuffer` 替换 `fileTypeFromFile` | 避开生产包动态导入缺失，且读取用成熟三方库 |
| `server/package.json`、`pnpm-lock.yaml` | 通过 `pnpm --filter server add read-chunk` 添加依赖 | 读取头部不再手写 fs |
| `test/server/video-container.test.ts` | 新增：四种容器头识别、只读头部、非视频/空文件/不存在返回 `null` | 锁住真实故障与边界 |
| `server/AGENTS.md`、`docs/modules/server/upload.md` | 记录 `fileTypeFromBuffer` + `read-chunk` 约束与生产包陷阱 | 防止改回 |

## 验证

- `pnpm exec vitest run test/server/video-container.test.ts`：7 项通过；
- `pnpm --filter server build` 后确认产物中 `detectVideoContainer` 调用 `fileTypeFromBuffer`，无 `fileTypeFromFile(` 调用；
- 将 `dist/server` 复制到无 `node_modules` 的临时目录，直接导入生产 chunk 调用容器探测：合法 MP4 返回 `mp4`，文本伪装 `.mp4`、空文件与不存在文件返回 `null`。

## 关联文档

- `docs/modules/server/upload.md`
- `server/AGENTS.md`
