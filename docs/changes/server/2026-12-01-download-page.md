# 安装包下载页

## 背景

安卓客户端要能从 PC 上直接下到安装包，不需要用户自己去翻构建目录。要求是「服务启动后访问一个地址就能下」，并且能告诉客户端版本与完整性。

## 放在数据目录，不放 `www`

第一版计划是构建时把 APK 拷进 `www/download/`，这行不通也不合理：

- `www.cmd` 会用 `web/dist` 覆盖 `server/www`，拷进去的东西下次构建就没了；
- APK 的更新频率远高于服务端安装包。为了换一个 APK 重新打一次 Inno Setup 安装程序，是纯粹的浪费；
- 数据目录里的文件可以直接替换，服务不用重启——每次请求重新读目录。

于是新增 `web.downloadDir`（默认 `download`），相对**应用数据目录**解析：开发态是 `server/download/`，安装版是 `%LOCALAPPDATA%\Anime Video\download\`。

## 三个固定路径

| 路径                      | 内容                                                          |
| ------------------------- | ------------------------------------------------------------- |
| `/download`、`/download/` | HTML 下载页，深色、无外部资源，手机在局域网点开即可           |
| `/download/app.apk`       | 安装包流式下载，带 `Content-Disposition` 与正确长度           |
| `/download/version.json`  | `{ available, version, notes, sizeBytes, updatedAt, sha256 }` |

目录里只认 `app.apk` 与 `version.json` 两个文件名，**不接受来自 URL 的文件名**，路径穿越没有入口。`version.json` 缺失或写坏时仍然可以下载，只是没有版本号与更新说明。

## 两个实现细节

**必须注册在 history fallback 之前。** `koa2-connect-history-api-fallback` 会把没有扩展名的 GET 改写成 `/index.html`，`/download` 会被当成前端路由——用户看到的将是播放器首页，而不是下载页。

**HEAD 不能直接给 null body。** Koa 的 body setter 遇到 `null` 会把状态归一成 204，系统下载器与浏览器探测时就拿不到 `Content-Length`。做法是先写空 Buffer、再显式覆盖 `Content-Length`：

```ts
ctx.body = Buffer.alloc(0);
ctx.set('Content-Length', String(info.sizeBytes));
ctx.status = 200;
```

## 安全与缓存

- 页面不显示服务器绝对路径：这一页任何内网设备都能访问，路径会带出 Windows 用户名。
- 更新说明经 HTML 转义，不能注入标签。
- 三个路径全部 `Cache-Control: no-store`：安装包会被直接替换，缓存会让用户拿到旧包。
- 下载页与安装包**不在配对校验范围内**（它们挂在 Web 端口，配对只作用于 API）：内网分发本来就是它的用途，APK 里也只有 CA 公钥。

## 验证

`test/server/download.test.ts` 13 条：路由匹配（含 `/download/../data` 这类不匹配）、目录缺失、大小/版本/备注/SHA-256 读取、文件变化后校验和更新、版本文件写坏仍可分发、页面渲染（版本、大小、下载入口、无包提示、XSS 转义）、中间件（404、200 + 类型 + 长度 + 附件名、405、放行）。

端到端（临时端口 3131）：页面 200 且含版本与按钮、`version.json` 字段齐全、`HEAD` 200 + 3MB、`GET` 完整 3MB、SPA 路径仍走 fallback。
