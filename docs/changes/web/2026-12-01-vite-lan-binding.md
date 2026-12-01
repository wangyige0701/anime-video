# 开发服务器绑定全部网卡并按 WEB_PORT 取端口

- 日期：2026-12-01
- 模块：web
- 类型：修复

## 背景

用安卓模拟器验证移动端页面时打不开 `http://10.0.2.2:<端口>/`，两个原因叠在一起：

1. `vite.config.ts` 的 `server` 只配了 `fs.allow`，没有 `host`。Vite 默认只监听本机，在这台机器上还解析成了 `::1`（IPv6 回环）——模拟器通过宿主机的 IPv4 别名 `10.0.2.2` 访问，永远连不上。真机连局域网 IP 同样连不上。
2. 端口只说了一半：`config.yaml` 里 `web.devWebPort = 5173`（vite 实际用的），而 `front.cmd`/`back.cmd` 注入的 `WEB_PORT=3021` 会被**服务端的发现广播**读走，于是客户端从广播里拿到 3021、看到的是 5173，对齐不了。

## 目标与取舍

**开发服务器绑 `0.0.0.0`**：这个项目的调试场景就是「手机/模拟器连电脑」，只监听本机等于没法调试。开发服务器本来就只在本机开发时启动，暴露到局域网是预期行为。

**端口优先取 `WEB_PORT`**，与 `front.cmd` 注入值、以及广播给客户端的 `webPort` 保持同一个来源；没注入时回落到 `devWebPort`（5173）。这样「广播说 3021、实际在 5173」的错位不会再出现。

**`strictPort: true`**：端口被占用时直接失败。这条与发布端口的约定一致（占用即失败，禁止静默换端口）——开发态静默换端口会让广播里的值再次变成错的，是更隐蔽的故障。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/vite.config.ts` | `server` 增加 `host`、`port`、`strictPort` | 模拟器/真机可达，且端口与广播一致 |

## 实现要点

- `port: Number(process.env.WEB_PORT) || config.web.devWebPort`：`Number('')` 是 0，`||` 会正确回落到配置值；直接 `parseInt` + 判 NaN 也可以，这里用更短的写法。
- `host: true` 等价于绑 `0.0.0.0`（同时双栈），Windows 上会打印两个监听项。
- 发布路径不受影响：生产由 `server/cli/web.ts` 提供静态文件，不经过 vite。

## 行为变化与兼容性

- 开发时 `vite` 会在局域网可访问，终端会打印 Network 地址。
- 用 `front.cmd` 启动时端口是 3021；裸跑 `pnpm --filter web run dev` 时是 5173，与 `config.yaml` 的 `devWebPort` 一致。
- 端口占用会直接报错退出，而不是自动 +1。

## 验证

- 配置改动后正在运行的 vite 热重启，`netstat` 显示 `0.0.0.0:3021` 与 `[::]:3021`（改前是 `[::1]:5173`）。
- 模拟器 `ping 10.0.2.2` 通；用 `am start -a android.intent.action.VIEW -d http://10.0.2.2:3021/` 打开后，宿主机 3021 出现来自模拟器的 `TIME_WAIT`、3020 出现 `ESTABLISHED`，说明页面与接口都被实际访问。
- `pnpm --filter web build` 未受影响（本改动只在 dev server 上生效）。
- 未做页面观感确认：MuMu 该虚拟显示 `screencap` 输出全黑。

## 关联文档

- `AGENTS.md`「本地开发」相关段落
- `docs/configuration.md`
