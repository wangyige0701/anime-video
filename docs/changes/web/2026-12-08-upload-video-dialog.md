# P8④ 前端上传对话框与主题化进度条

## 背景

服务端三批（会话 / 落位 / 图片入库）已就绪，缺前端。这一批补入口、对话框、分片发送、续传与进度展示；进度条样式按用户反馈又迭代了三轮。

## 改动

### 1. 入口

`DetailSeason.vue` 的季标题行加「上传」按钮，`useEditable()` 同档（手机与只读设备不提供）。常驻但低调、悬停提亮——每季挂一个显眼按钮会把标题行变成工具条。

目标季由标题行给死，对话框不提供「换个目录」。

### 2. 对话框（`components/library/UploadVideoDialog.vue`）

- 选文件：点击或拖拽，`accept="video/*,.mkv,.flv,.avi,.m4v"`。
- 文件名可改，前端先过 `sanitizeEntryName()`。
- 按服务端下发的 `chunkSize`（8MiB）切片，顺序 PUT，单片失败重试 2 次。
- 完成后 `POST .../complete`，成功即 `dialog.confirm(result)`；详情页 `getSeriesDetail()` 重取。

### 3. 续传（`utils/uploadSessions.ts`）

内存登记表，键「季 id + 文件名 + 字节数」。关掉对话框不删会话（服务端留 30 分钟），重开选同一文件会 `GET` 会话并显示「继续上传」，从 `floor(uploadedBytes / chunkSize)` 续。会话 404/410 时静默改走新上传。

不写 localStorage：为几分钟就过期的会话加一张业务表不划算；刷新即忘记是有意行为。

### 4. 错误处理

上传接口全部 `silentError: true`，错误由对话框内联显示。第一版没有这个开关时，同一条原因会弹两次（浮层 + 对话框），而且对话框里显示的是 axios 的 `Request failed with status code 400`——现在统一走 `getApiErrorMessage()`，显示服务端给出的具体原因。

### 5. 进度条（迭代三轮）

| 版本 | 问题 |
| --- | --- |
| `el-progress` + `:status` | 完成态被强制染成 Element 绿色，与主题打架 |
| `el-progress` + `:deep` 覆盖 | 条身颜色来自 Element 内部变量，改不动，观感是一根灰白细线 |
| 自绘 `.track` / `.fill`，10px | 能上主题色，但渐变终点 `l-7` 在五个主题下都发白，像一根白线 |
| **自绘 6px（最终）** | 渐变收到 `primary → l-5`，轨道 26% 白 + 1px 内描边，辉光收到 8px |

最终样式：

```scss
.track { height: 6px; background: rgb(255 255 255 / 26%); box-shadow: inset 0 0 0 1px rgb(255 255 255 / 10%); }
.fill  { background: linear-gradient(90deg, primary, l-5); box-shadow: 0 0 8px primary 50%; }
.is-done .fill   { → l-6，辉光加强 }
.is-failed .fill { danger → warning }
```

轨道**不用主题底色**：对话框底色是 `d-5`，拿 `d-4/d-5` 当轨道等于没有槽，进度条会变成悬空亮线。

### 6. 完成态按钮

完成态不再显示「放弃」（那时会话已结束，按钮语义只剩「关闭」），只留「完成」。

## 验证

- `web type-check`、`web build`、`check-vue-tags.mjs` 通过。
- 端到端冒烟（真实库，只写 `.part`）：
  - 20MB 假 mp4：三片上传完成（307 MB/s），complete 返回 400「文件内容不是可识别的视频容器（支持 MP4/M4V/MOV、MKV/WebM、FLV、AVI）」，临时文件被服务端清除，季目录视频数不变。
  - 成功路径用 `route` 拦截 complete 返回成功：进度 100%、只剩「完成」按钮、点击后对话框关闭（不写库）。
- **五主题实测**（星空紫 / 深海蓝 / 薄荷青 / 樱花粉 / 日落橙），每次跑 24MB 假文件在 33% 与 99% 两档截图对比：槽清楚、填充保持各自色相、分界明确。
- 冒烟留下的 `.part` 已全部清理，真实季目录视频数与测试前一致。

## 已知限制

- 不做跨页面刷新续传（需要持久化 `uploadId` 与一张新存储表）。
- 前端暂未接图片上传入口（服务端 `POST /series/:id/images/upload` 已就绪）。
- 一次只能传一集：服务端按季串行。
