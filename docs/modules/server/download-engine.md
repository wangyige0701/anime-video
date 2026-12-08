# 下载引擎（qBittorrent / aria2）

可选能力，默认关闭。服务端**不实现 BT 协议、不 `spawn` 任何下载器进程**：真正的下载由用户自己装的 qBittorrent 或 aria2 完成，这里只是一个很薄的 HTTP / JSON-RPC 客户端。

> 注意与 [`server/src/download/`](../../../server/src/download/) 区分：那个目录是「安装包下载页」（APK 的静态页与文件流），与这里的下载引擎无关。两者名字像，功能完全无关。

对应设计 `.workbuddy/design/05-download-upload.md` 第四节；安全边界见 `.workbuddy/design/04-security-review.md` 第七节。

## 模块

| 文件                            | 职责                                                         |
| ------------------------------- | ------------------------------------------------------------ |
| `src/downloader/types.ts`       | `DownloadEngine` 契约：`add` / `status` / `remove` / `probe` |
| `src/downloader/qbittorrent.ts` | qB Web API v2 适配器 + SID 会话缓存                          |
| `src/downloader/aria2.ts`       | aria2 JSON-RPC 适配器                                        |
| `src/downloader/magnet.ts`      | infohash 提取（qB 的任务键、落位时的 `sourceId`）            |
| `src/downloader/index.ts`       | 按设置构造引擎；未配置返回 `null`                            |
| `src/downloader/probe.ts`       | `POST /data/settings/download/engine/probe`                  |

## 契约

```ts
engine.add({ magnet, savePath }) → { taskId }
engine.status(taskId)            → { state: 'downloading' | 'completed' | 'error', progress, savePath?, message? }
engine.remove(taskId)            → void
engine.probe()                   → string   // 可读描述，失败抛 ApiError
```

`savePath` **只能由服务端按目标季目录决定**，不接受客户端传值——把下载器的写盘位置开放成可配置项，等于给接口一个任意写文件的入口。构造后仍要过 `assertWritableDirectory()`（见 P10 落位那一批）。

`state` 只有三种：qB 的 `stalledDL / checkingUP / pausedDL` 这类中间态一律算 `downloading`，排队与校验用户不需要区分。

## qBittorrent

| 步骤 | 调用                                      | 判据                                                                              |
| ---- | ----------------------------------------- | --------------------------------------------------------------------------------- |
| 登录 | `POST /api/v2/auth/login`（表单）         | 响应体是 `Ok.`，并从 `Set-Cookie` 取 `SID`                                        |
| 加种 | `POST /api/v2/torrents/add`（表单）       | 响应体 `Ok.`；`taskId` = 磁力的 infohash                                          |
| 进度 | `GET /api/v2/torrents/info?hashes=<hash>` | `progress >= 0.999` → `completed`；`state ∈ error/missingFiles/unknown` → `error` |
| 删除 | `POST /api/v2/torrents/delete`            | `deleteFiles=false`（文件由落位流程负责）                                         |
| 探测 | `GET /api/v2/app/webapiVersion`           | 200 即可用                                                                        |

两个必须记住的坑：

1. **加种必须带 `autoTMM=false`**，否则 `savepath` 不生效，qB 会按分类把文件挪到它自己的目录，落位时按 `savepath` 找就找不到。
2. **登录失败是 HTTP 200 + 文本 `Fails.`**，不是 401。按状态码判断会把密码错误当成功，之后每个请求都返回空数据。封 IP 才是 403。

`SID` 按「地址 + 用户名」缓存在进程内 30 分钟；qB 重启或会话过期后第一次调用会失败一次，适配器**不自动重登**——重登会把「密码被改」这种情况变成静默降级，宁可让用户看到一次失败。

## aria2

| 步骤 | 方法                | 说明                                                                                               |
| ---- | ------------------- | -------------------------------------------------------------------------------------------------- |
| 加种 | `aria2.addUri`      | params `[[magnet], { dir }]`；`taskId` = 返回的 `gid`                                              |
| 进度 | `aria2.tellStatus`  | `status=complete` → `completed`；`error`/`removed` → `error`；进度 `completedLength / totalLength` |
| 删除 | `aria2.forceRemove` |                                                                                                    |
| 探测 | `aria2.getVersion`  |                                                                                                    |

- aria2 **没有用户名概念**，只有 `--rpc-secret`。设置页只有一组「用户名 / 密码」两栏（qB 需要用户名），因此 aria2 下**密码栏会被当作 secret**，用户名忽略；设置的说明文案里写明这一点，不要让人以为填的用户名生效了。
- 开了鉴权时 `token:<secret>` 必须是 `params` 的**第一个元素**，这是 aria2 的约定，漏了会拿到「Unauthorized」但错误码 24 不明说原因。
- RPC 错误码 24 单独翻成「RPC 密钥不正确」，比原文 `Unauthorized` 可操作。

## 设置字段

`settings.json` 的 `download.engine`：

```jsonc
{ "kind": "qbittorrent" | "aria2" | "none", "url": "http://127.0.0.1:8080", "username": "admin", "password": "…" }
```

- `kind` 是拼错的枚举值时**归一到 `none`**：拿未知引擎去发请求比不下载更糟。
- `url` 只接受不带路径的 http(s) origin，且**不允许内嵌 `user:pass@`**（凭据有独立字段，写进 URL 会随日志外泄）。host 不做白名单：下载器就在用户自己的机器或局域网里，钉死等于不可用。这条校验的信任前提与 `localOnly` 同层——只有本机管理员能改设置。
- `password` **不 trim**：首尾空格可能是密码本身。缺省表示不改，`''` 才是清空。
- 视图里密码只回显 `****` + 尾四位；`configured = kind !== 'none' && url !== ''`，**不猜**密码对不对——那是「测试连接」的事。

## 只支持同机下载器

`savePath` 传的是**服务端视角的季目录**，下载器原样使用。下载器跑在另一台机器（NAS 上的 qB）时，同一个路径字符串在那边指向别处，落位会找不到文件。

因此这一批只支持「下载器与服务端在同一台机器」。路径前缀映射（下载器侧 `/downloads` ↔ 服务端 `D:/library`）等真有需求再加：它需要双向映射与库根参与，属于新功能而不是补丁。

## 未实现（下一批）

- 完成后落位（找季目录里最大的新视频文件 → 同卷 rename / 跨卷 copy → 新增集或换源）。
- 前端：设置页「下载器」分组、季卡「交给下载器」入口、任务进度显示。

进度与任务表的接线见 [downloads.md](./downloads.md)：**没有后台轮询**，只在用户点「刷新」时问一次下载器。
