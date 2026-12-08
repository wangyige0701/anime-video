# 上传（前端）

**上传一律只面向电脑端**：所有文件选择入口都挂在 `useEditable()`（电脑形态 **且** 管理权限）上，手机与只读设备上连入口都不渲染——用户明确要求「添加视频 / 所有文件上传不考虑移动端」。新增上传入口时同样用 `useEditable()`，不要用 `useCanManage()`（那只回答权限，手机配了管理码也会显示）。

## 视频

详情页每一季的标题行有一个低调的「上传」入口，点开是 `UploadVideoDialog`：选文件 → 分片上传 → 校验落位。

同一个对话框还承担**换源**：集卡片的更多菜单 →「更换片源」。流程一模一样，只是多带一个目标集 id，落位后要应用服务端带回的 id 映射。

服务端契约见 [docs/modules/server/upload.md](../server/upload.md)。

## 入口

`DetailSeason.vue` 的 `.season-title` 里，`editable`（`useEditable()`）时渲染。与标题编辑、集类型标记同一档权限：手机与只读设备上不提供。

按钮常驻但低调，悬停才提亮——每年番动辄两三季，每季挂一个显眼按钮会把标题行变成工具条。

目标季由调用方给死（`seasonId`），对话框里**不提供「换个目录」**：上传是「给这一季补一集」，能选目录就变成另一个功能，还要重走一遍路径授权。

换源入口在集卡片的集号行右侧：一个与「特别篇」标签同档的「更多」按钮（默认透明、悬停或激活才露出，触屏设备常显），菜单目前只有「更换片源」；P9 的「复制磁力 / 交给下载器」也会挂这里，不再往集号行堆按钮。

## 流程

1. 选文件：点击或拖拽，`accept="video/*,.mkv,.flv,.avi,.m4v"`（浏览器认 `video/*`，mkv/flv 要显式列）。
2. 文件名默认原名、可改，走 `sanitizeEntryName()`（与服务端 `normalizeEntryName()` 同一套规则的前端预检）。
3. `POST /upload/sessions` 拿 `uploadId` 与 `chunkSize`（服务端下发 8MiB，**前端必须按它切**）。换源请求额外带 `replaceEpisodeId`。
4. 顺序 `PUT .../chunks/:index`，单片失败重试 2 次（间隔 400/800ms）。
5. 全部传完 `POST .../complete`，服务端校验容器并 rename 落位。
6. 成功后 `dialog.confirm(result)`：新增时详情页 `getSeriesDetail()` 重取；换源时还要先应用 id 映射，见下。

## 图片

图片上传挂在**图片管理面板**（`detail/DetailImageManage.vue`，入口在海报右上角，`editable` 时显示）。理由：图集本身就是「有哪些图 + 什么顺序」，分成「上传」和「排序」两个入口会让人上传完再去找排序。

- 面板里的图片是**绝对路径**（与 `series.images` 一致），上传接口返回的是 `.img/upload-<hash>.<ext>` 引用，`utils/imageUpload.ts` 负责转成绝对路径再挂进顺序。**引用一律用 `/`**：服务端 `isImageReference()` 只认 `.img/` 前缀且不接受反斜杠，Windows 上 `path.join` 出来的 `.img\a.jpg` 会被整条丢弃。
- 一次最多 20 张（与服务端 `imageUploadCompleteSchema` 一致），按服务端下发的 1MiB 切片、单片重试 3 次。
- 单张失败只提示、不回滚整批：成功的那几张已经在 `.img` 里了。
- 上传后图片立即进入系列 `.img` 并追加到图集；面板里的顺序要**点「保存」**才覆盖落库，保存走系列或季的图集接口（由调用方决定）。
- 季详情页上传的图同样落在**系列目录**的 `.img`（服务端按 `seriesId` 反查），季图集只存引用。

## 换源：为什么要立刻迁移 id

换源后文件名来自新片源，`episode.id` 跟着变，浏览器里以 id 为主键的进度/收藏会失联。响应的 `replace.idMapPatch` 只含本次 `old→new` 与新的 `generatedAt`：

- `DetailSeason` 拿到结果后 `emit('replaced', info)`，详情页在 `handleReplaced()` 里 `applyIdMap(database, info.idMapPatch)`——**不等刷新**，否则这一集播完写的还是旧 id；
- 其它设备下次启动由 `applyPendingIdMap()` 读 `GET /data/library/id-map` 追平同一个 `generatedAt`；
- 被替换的集如果正在播，先 `VideoBox.close()` 再重取系列：旧文件已经不在原位，继续播只能读到缓存；
- 应用映射后重读一次「最后观看」，被换的正好是那一集时高亮要跟着新 id 走；
- 提示语区分 `replace.trashed`：旧文件进了回收目录，或移动失败留在原处。

`applyIdMap()` 会**顺着映射链走到底**（同一集换源两次得到 A→B、B→C 时不会停在中间的 B），环与断链都停在当前值。

## 续传

`utils/uploadSessions.ts` 是一张**只在内存**的登记表，键是「季 id + 目标集 id + 文件名 + 字节数」——换源要按目标集分开，否则同一季里给两集换同一份文件会互相覆盖登记。

- 关掉对话框不删会话，会话在服务端留 30 分钟；再次打开选同一个文件会 `GET` 会话，看到「继续上传」并从 `floor(uploadedBytes / chunkSize)` 续。
- 不写 localStorage：为一份几分钟就过期的会话加一张业务表不划算，刷新即忘记是**有意行为**。
- 会话 404/410（过期或服务重启）时静默改走新上传，不弹错误——用户没做错什么。

## 错误与进度

- 上传相关的接口全部带 `silentError: true`：错误由对话框**就地**显示（进度区下方红字），否则同一条原因会弹两次——一次浮层、一次对话框里。文案走 `getApiErrorMessage()`，不把 axios 的英文原文露给用户。
- 进度按「已完成片数」推进，不用 `onUploadProgress`：一片一两秒，按片更新已经够平滑，而 `onUploadProgress` 对 Blob 的支持各浏览器不一致。
- 失败后「重试」从 `doneBytes` 续，不整份重传。

## 进度条为什么是自绘的

试过 `el-progress` + `:deep(.el-progress-bar__inner)`：条身颜色来自 Element 自己的变量与内联样式，在对话框主题里改不动，实际观感是一根灰白细线。

现在是一个 `.track` + `.fill` 的两层 div：

- 轨道 `rgb(255 255 255 / 26%)` + 1px 内描边——**不用主题底色**，因为对话框底色本身就是 `d-5`，拿 `d-4/d-5` 当轨道等于没有槽；
- 填充 `linear-gradient(primary → l-5)`，**终点不冲到 `l-7/l-9`**：五个主题下更亮的终点都会让条身末端发白，整条看起来像白线，只剩起点一小段带主题色；
- 高度 6px、圆角 999px，辉光收到 8px（6px 的条铺 12px 光晕会糊成一团）。
- 三种状态（上传中 / 完成 / 失败）靠 `.is-done` / `.is-failed` 换渐变，**不用 `el-progress` 的 `status`**——它会把完成态强制染成 Element 的绿色，与主题打架。

五套主题（星空紫 / 深海蓝 / 薄荷青 / 樱花粉 / 日落橙）都实测过 33% 与 99% 两档：槽清楚、填充保持各自色相、分界明确。

## 已知限制

- 不做跨页面刷新的续传（需要持久化 `uploadId` 与一张新存储表）。
- 一次只能传一集：服务端按季串行，UI 也不做队列。
- 同名文件不自动改名，服务端 409 后由用户删同名文件或改名重试。
- 图片不做跨页面刷新续传：批量上传是「一次选一张批」，失败的单张在面板里提示后重选即可。
