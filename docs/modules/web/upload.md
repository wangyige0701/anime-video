# 上传视频（前端）

详情页每一季的标题行有一个低调的「上传」入口，点开是 `UploadVideoDialog`：选文件 → 分片上传 → 校验落位。

服务端契约见 [docs/modules/server/upload.md](../server/upload.md)。

## 入口

`DetailSeason.vue` 的 `.season-title` 里，`editable`（`useEditable()`）时渲染。与标题编辑、集类型标记同一档权限：手机与只读设备上不提供。

按钮常驻但低调，悬停才提亮——每年番动辄两三季，每季挂一个显眼按钮会把标题行变成工具条。

目标季由调用方给死（`seasonId`），对话框里**不提供「换个目录」**：上传是「给这一季补一集」，能选目录就变成另一个功能，还要重走一遍路径授权。

## 流程

1. 选文件：点击或拖拽，`accept="video/*,.mkv,.flv,.avi,.m4v"`（浏览器认 `video/*`，mkv/flv 要显式列）。
2. 文件名默认原名、可改，走 `sanitizeEntryName()`（与服务端 `normalizeEntryName()` 同一套规则的前端预检）。
3. `POST /upload/sessions` 拿 `uploadId` 与 `chunkSize`（服务端下发 8MiB，**前端必须按它切**）。
4. 顺序 `PUT .../chunks/:index`，单片失败重试 2 次（间隔 400/800ms）。
5. 全部传完 `POST .../complete`，服务端校验容器并 rename 落位。
6. 成功后 `dialog.confirm(result)`，详情页 `getSeriesDetail()` 重取（新集是扫描出来的，本地数组不会自己长）。

## 续传

`utils/uploadSessions.ts` 是一张**只在内存**的登记表，键是「季 id + 文件名 + 字节数」——三者一致才可能是同一份文件。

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
