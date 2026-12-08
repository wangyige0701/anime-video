# 图片上传入口（图片管理面板）+ 图集引用转换修复

## 背景

服务端 `POST /data/series/:id/images/upload`（P8③）早就就绪，缺前端入口。设计 `05` 的落点是「挂在图片管理面板」：图集本身就是「有哪些图 + 什么顺序」，分成「上传」和「排序」两个入口，用户上传完还得再找地方排序。

顺带修了一个**只在 Windows 上出现、且非常难查**的问题：图集写入把绝对路径转引用时，`path.join` 出来的是反斜杠，服务端的 `isImageReference()` 只认 `.img/` 前缀且拒绝反斜杠，于是整条请求被静默过滤——**接口返回 200、顺序却没落库，刷新后又回弹**。季详情页更直接：它把绝对路径原样传给季图集接口，一次都没成功过。

## 改动

### 1. 面板（`components/detail/DetailImageManage.vue`）

- 顶部改成一行工具条：说明在左，「上传图片」胶囊在右（`label` 包隐藏 `input[type=file]`，点哪都触发）。
- `upload` 是可选回调：不传就不渲染上传入口、不显示上传说明（季图集等场景由调用方决定）。
- 上传中按钮禁用并显示「上传中 2/5」，`title` 里给文件名与当前文件百分比；`save()` 期间同样禁止再点。
- 上传成功后把新图**追加到本地顺序末尾**（`mergeUnique` 去重），用户接着拖到想要的位置；提示语明确「拖到合适位置后点保存」。
- 单张失败逐条 `ElMessage.warning`（「文件名：原因」），成功的几张不清空、不回滚。
- 空图集不再是一片空白：给一句「还没有图片」的说明，否则 0 张图的系列连入口都找不到。

### 2. 上传逻辑（`utils/imageUpload.ts`）

| 步骤   | 行为                                                                                                    |
| ------ | ------------------------------------------------------------------------------------------------------- |
| 建会话 | `POST /upload/sessions { kind: 'image', seriesId, fileName, size }`，`chunkSize` 用服务端下发的 1MiB    |
| 分片   | 顺序 PUT，单片失败重试 3 次（300/600ms）                                                                |
| 入库   | 一批 `uploadId` 交给 `POST /series/:id/images/upload`，返回 `created`（`.img/<hash>.<ext>`）与 `failed` |
| 收尾   | 每张失败的文件删掉已建会话；入库整体失败时逐张报失败并清会话                                            |

- `IMAGE_UPLOAD_MAX = 20`，与服务端 `imageUploadCompleteSchema` 一致；超出的部分直接截断并提示。
- 返回的 `images` 已经用 `imageRefToPath()` 转成绝对路径，面板不需要知道引用格式。

### 3. 引用转换（`utils/series.ts`）

- `getSeriesImageName()` 返回的引用**统一用 `/`**：`.img\a.jpg` → `.img/a.jpg`。这是系列 `images/add|remove|set` 与季图集接口能生效的前提。
- 既有单测 `test/web/series-values.test.ts` 把反斜杠写成了期望值（注释还写着「可直接作为引用名回传」），等于**用测试固化了这个 bug**，两处断言一并改成正斜杠。
- 新增 `imageRefToPath()`：`.img/upload-x.webp` → `<系列目录>\.img\upload-x.webp`，上传结果并入图集顺序时用。
- 季详情页的 `commit` 改为「绝对路径 → 引用」后再提交；`hostSeries` 还没加载时直接返回失败，不拿目录名拼一个必然被拒的引用。

### 4. 入口（`DetailImage.vue`）

- 入口按钮从「多图才出现」改为「可编辑就出现」，否则 0/1 张图的系列永远没有地方传第二张；图标换成 `Picture`，标题「管理图片（上传 / 排序）」。
- 空图集在海报位置显示「暂无图片」。
- 入口仍由 `useEditable()` 控制（电脑形态 **且** 管理权限），移动端不渲染。

### 5. 会话限流

`shared/security-limits.ts` 的 `uploadSession` 从 20 提到 40：一个文件一个会话，批量图片一次最多 20 张，原上限会让「传完 20 张图再传一集视频」直接 429。

## 验证

- `test/web/image-refs.test.ts`：7 例通过（反斜杠归一、目录末尾分隔符、往返转换、结果满足 `.img/` 前缀且无反斜杠）。
- `test/server/local-only.test.ts`：16 例通过（新增上传四端点与图片入库都在本机专属规则内；局域网只读设备打上传一律 403）。
- `pnpm --filter web type-check`、`pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- 真实浏览器（Edge + playwright-core，上传链路用 route 拦截，不碰真实片库）：
    - 系列页海报右上出现「管理图片」；面板里点「上传图片」选两张 PNG → 每张 3 片（2.2MB / 1MiB）→ 网格 1 → 3 张，提示「已上传 2 张…」。
    - 点「保存」→ 请求体 `{"images":[".img/4bfbcbeb.webp",".img/upload-fake-a.webp",".img/upload-fake-b.webp"]}`（**正斜杠引用**）。
    - 季详情页同一套操作 → `PUT /data/season/:id/images` 请求体 `{"images":[".img/4bfbcbeb.webp"]}`（修复前会是绝对路径，服务端整条拒绝）。
    - 手机 UA（iPhone）打开同一页：`.manage`、`.upload-entry`、图片上传入口数量均为 **0**——上传 UI 在移动端不存在。

## 已知限制

- 不做图片上传的跨页面续传：批量上传是「一次选一批」，失败的单张重选即可。
- 面板里的顺序要手动点「保存」；上传本身已经写进图集（追加在末尾）。
- 图片单张上限沿用服务端 `imageMaxDownloadBytes`（8MiB），前端不做预检：超限由服务端返回明确原因。
