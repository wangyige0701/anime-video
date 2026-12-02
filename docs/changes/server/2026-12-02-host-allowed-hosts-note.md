# Host 白名单留扩展说明：自建域名 / 反向代理怎么加

## 背景

`security/local-host.ts` 的白名单只装「本机自己的名字」——回环、网卡 IP、计算机名、`10.0.2.2`。PC 与手机用 `localhost` / 内网 IP 访问都在名单内，但部署到 NAS 后用 `http://nas.lan:47823` 这类自建域名会直接 403。

这件事本轮**不实现**（用户明确说暂时用不上），但扩展路径要写清楚，否则下次遇到时得从 rebinding 的原理重新推一遍。

## 改动

纯注释，无行为变化：

- `server/src/security/local-host.ts`：在 `localHostnames()` 上方写明三步扩展——`shared/config.d.ts` 的 `server` 段加 `allowedHosts: string[]`、`config.yaml` 给默认空列表（解析器会自动生成 `SERVER_ALLOWED_HOSTS` 环境变量与 `--server.allowedHosts` 覆盖）、在 `localHostnames()` 里小写化后并进 `names`；`isAllowedHost()` 与 `hostGuard()` 不用改。
- `server/middlewares/host-guard.ts`：把「若部署在反向代理之后需要补白名单」这句改成指向上面那段说明。

同时写清放宽的代价：域名只要能解析到本机，DNS rebinding 也能借它进来，所以这份列表必须是用户自己写的字面量，不能取自请求头或任何客户端可控输入。

## 验证

注释改动，`tsc -p server/tsconfig.build.json` 通过；`test/server/host-guard.test.ts` 10 条不变、全量 `vitest` 通过。
