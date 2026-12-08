# 上传递交边界收紧：目标目录 realpath 复核 + 文件内容识别换成 `file-type`

- 日期：2026-12-08
- 模块：server
- 类型：修复
- 涉及模块：server（依赖：`file-type`）

## 背景

对上传链路做了一次安全复查，发现三类缺口：

1. **目标目录只判了内部目录，没有判白名单**。`resolveSeasonTarget()` / `resolveReplaceTarget()` / `resolveImageTarget()` 只调 `assertUserWritablePath()`（挡 `.data`），把「目录是否在配置的库根内」交给调用方上游。上游确实来自 `Series` / `Season` 的扫描与查找，但 `.img` 是上传时才建的：一个指向库外的 Junction 能让图片写到配置目录之外；换源会话可以活 30 分钟，期间目标季目录被替换也无从发现。
2. **`.part` 只按大小校验**。`fs.stat` 会跟随符号链接：有人把临时文件换成指向系统文件的链接、大小又恰好对得上时，`rename` 会把链接搬进季目录，`open('a')` 会把分片追加到那个目标文件。
3. **容器识别是自己写的 16 字节签名**。能认出「偏移 4 是 ftyp」，认不出「这是不是合法的 MP4 结构」；EBML 只比四个字节，任何以 `1A 45 DF A3` 开头的文件都会被当成 Matroska。

## 目标与取舍

| 问题         | 考虑过的方案                    | 取舍                                                                                                                                             |
| ------------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 目录越界     | `is-path-inside` 这类纯字符串库 | 不解决符号链接/Junction，恰恰是真正的绕过路径；继续用 `Common.resolveRealPath()` + `path.relative` 的 realpath 判定                              |
| 文件名       | `sanitize-filename`             | 它是**静默改写**（删掉非法字符），本项目要的是**拒绝并说明原因**；且现有 `normalizeEntryName()` 已覆盖 NFKC、零宽/RTL、80 字符、保留名，比它更严 |
| 容器识别     | 继续手写 magic bytes / ffprobe  | 手写太松；ffprobe 在请求里跑 4GB 文件要几十秒。改用 `file-type`：成熟维护、解析真实结构、只按需读头部（实测 200MB 1ms）                          |
| `.part` 校验 | `stat` → `lstat`                | 改一行即可堵住符号链接；同时要求「普通文件」                                                                                                     |
| 内部目录     | 只拒 `.data`                    | `.trash`（换源旧文件）同样不该有 HTTP 读写入口，改为内部目录集合；`.img` 必须留在可读写范围内                                                    |

## 涉及文件

| 文件                                           | 改动                                                                                            | 原因                                                    |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `server/src/library/paths.ts`                  | 新增 `TRASH_DIR_NAME`、`isInternalDirPath()`、`assertWritableDirectory()`；读写断言改判内部目录 | 内部目录集合 + realpath 白名单的唯一实现                |
| `server/data/common.ts`                        | `isAllowedDirectory()` 改判 `isInternalDirPath()`                                               | `.trash` 与 `.data` 同一边界，路由与写入口共享          |
| `server/data/series.ts`                        | `writeImageFile()` 写 `.img` 前 `assertWritableDirectory()`                                     | 图床下载同样不能写到库外                                |
| `server/controller/UploadController.ts`        | 三个目标解析函数改调 `assertWritableDirectory()`；`.img` 先建后复核                             | 会话创建时就拒绝，别等传完 1GB                          |
| `server/src/upload/complete.ts`                | 落位前复核目标目录、目录一致性检查；`lstat` 要求普通文件                                        | 会话存活期间目录可变                                    |
| `server/src/upload/replace.ts`                 | 同上（换源分支）                                                                                | 同上                                                    |
| `server/src/upload/images.ts`                  | 每张落位前复核 `.img`、`lstat` 要求普通文件；越界记 `failed`                                    | 单张失败不连坐，但要写不出去                            |
| `server/src/upload/chunks.ts`                  | `stat` → `lstat`，非普通文件 400                                                                | `open('a')` 会顺着符号链接写                            |
| `server/src/upload/container.ts`               | 删掉手写签名，改用 `file-type`（`detectVideoContainer` 变 async）                               | 识别真实容器结构                                        |
| `server/src/library/names.ts`                  | 保留名判定改为「第一个点之前、去掉结尾空白」；补 `CONIN$` / `CONOUT$`                           | `CON .txt`、`CON.` 在 Windows 上同样是设备名            |
| `server/controller/{Image,Video}Controller.ts` | `X-Content-Type-Options: nosniff`                                                               | 用户放进库的文件不能靠浏览器改猜类型                    |
| `server/package.json`                          | 新增依赖 `file-type`                                                                            | 见上                                                    |
| `server/test/library-paths.test.ts`            | 新增「内部目录边界」2 例                                                                        | `.trash` 拒读写、`.img` 仍可读                          |
| `server/test/library-create.test.ts`           | 新增「上传路径边界」2 例 + 图片越界 1 例                                                        | 落位前 403、`.part` 被换成目录时 400、图片越界记 failed |
| `server/test/library-names.test.ts`            | 保留名用例补 `CON .txt` / `CONIN$` 等                                                           | 防止回退                                                |

## 实现要点

- `assertWritableDirectory()` 做两件事：先按路径段拒内部目录，再用 `Common.isAllowedDirectory()` 判 realpath 白名单。上传链路调用两次：**创建会话时** + **落位前**。后者是真正的兜底——30 分钟的会话窗口足够让别人把目录换掉。
- `.img` 采用「先 `mkdir` 再复核」：目录不存在时 `resolveRealPath()` 会从真实祖先把路径拼回来，判定的是「最终会创建在哪」；已存在时（可能是 Junction）判定的是真实位置，失败不删目录（不是我们建的）。
- `file-type` 只映射白名单内的四组 MIME（mp4 家族、matroska/webm、flv、avi），其它类型即使识别出来也按「认不出」拒绝——扩展名白名单里没有它们，落位后播不了。代价是比手写签名严格（只有 EBML 头、没有 DocType 的截断文件会被拒），这类文件本来就播不了。
- 图片仍走 `inspectImage()`：四种格式的 magic bytes + `image-size` 像素上限，与 `allowedImageExtensions` 一一对应。这里没有换成 `file-type`：判定内容相同，换库只会让下载链路多一层异步。

## 行为变化与兼容性

- 写到白名单外的目录从「可能成功」变成 **403**。正常库不受影响：目标目录本来就来自扫描结果。
- 容器识别变严格：截断的容器文件会被拒（以前只要前 16 字节像就放行）。
- `.trash` 不再能通过图片/视频接口读取。之前没有任何入口该读它，属于收紧。
- 文件名新增拒绝：`CON .txt`、`LPT1 .mkv`、`CONIN$`、`CONOUT$.mp4`（Windows 设备名）。
- 新增运行期依赖 `file-type`（已打进 `dist/server`，发布不需要额外 node_modules）。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- `pnpm --filter server build` 通过（确认 `file-type` 被打进产物，不依赖运行期 node_modules）。
- `server/test/library-create.test.ts` 35 例、`server/test/library-paths.test.ts` 6 例、`server/test/library-names.test.ts` 7 例、`server/test/upload-session.test.ts` 13 例通过。
- 全量 `pnpm exec vitest run` 123 文件 1161 例通过。
- **未验证**：真实 Windows Junction 场景（创建 Junction 需要权限，用例用「目录占住 `.part`」与「白名单外会话」覆盖同一条判定分支）。

## 关联文档

- `docs/modules/server/upload.md`「目标解析与安全」「容器识别（`file-type`）」
- `server/AGENTS.md`（内部目录边界、写入口断言、容器识别）
- 设计 `04` 第四节（越界与符号链接）、`05` 5.1
