# 下载目录认任意 `.apk`：不用再把「本地动画.apk」改名

## 问题

`server/src/download/info.ts` 固定读数据目录下的 `app.apk`。而安卓构建产物现在叫 `本地动画.apk`（见 `2026-12-02-launcher-icon-and-apk-name`），部署时每次都要手动改名并拷进下载目录——忘了改名下载页就一直是「尚未提供安装包」，文件却明明躺在目录里。这条约定只写在注释里，很容易漏。

## 改法

`resolveApk()` 扫描下载目录，选择规则：

1. 有 `app.apk` 就用它（想钉住某个包时放这个名字）；
2. 否则取**修改时间最新**的 `.apk`，刚拷进去的包就是它；时间相同时按文件名排序，结果稳定；
3. 非 `.apk` 一律不分发，URL 里仍然只有 `/download/app.apk` 一条固定路径，不接受文件名参数，路径穿越没有入口。

`DownloadInfo` 增加 `filePath`（服务端开流用，不返回给客户端），`fileName` 改为选中包的本名。下载响应的附件名：

```
Content-Disposition: attachment; filename="anime-video-1.3.0.apk"; filename*=UTF-8''本地动画.apk
```

`filename*` 用真实文件名（中文走 RFC 5987 编码），`filename=` 保留原来的 ASCII 名给不认 `filename*` 的老客户端。用户手机上存下来的就是 `本地动画.apk`。

顺带删掉 `getApkPath()` 与 `listApkFiles()`：前者与本逻辑重复（会导致「信息读 A、下载 B」），后者没有任何调用点，扫描目录已经覆盖它的用途。

## 验证

`test/server/download.test.ts` 新增 5 条：

- 文件名不是 `app.apk` 也能分发，`fileName` / `filePath` 指向本名；
- 多个包取修改时间最新的（用 `utimes` 固定时间，不依赖写入顺序）；
- 明确放了 `app.apk` 时以它为准；
- 只有 `.zip` / `.apk.bak` 时不可用；
- 中文文件名的包：`filename*=UTF-8''本地动画.apk` 与 `filename="anime-video-latest.apk"` 同时存在。

`tsc -p server/tsconfig.build.json` 通过，全量 `vitest` 通过。

## 同步的文档

- `docs/configuration.md`：下载目录说明改为「认任何 `.apk`」；
- `AGENTS.md`：同一条约定；
- `android/app/build.gradle.kts`：产物名注释里不再要求改名。
