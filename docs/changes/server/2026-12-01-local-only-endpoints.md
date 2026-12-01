# 手机端收口：配对码、AI 与 Bangumi 配置及同步只在电脑上开放

## 背景

移动端适配完成后，手机上能打开完整的设置页与详情页，于是出现了「能点但一定失败」的入口：

- 「客户端」分组显示一次性配对码，而 `/pair/code` 只接受回环来源，手机打开只能看到 `------`；
- 「外部服务」分组可以读改 AI 与 Bangumi 凭据；
- 详情页的「同步 Bangumi」按钮会写服务端片库的季集标题与顺序。

这三类都属于「坐在运行服务的那台电脑前才有意义」的操作。只靠前端隐藏入口不够：手机配对后拿到长期 token，直连接口仍然可以调用。

## 改动

### 判定口径

只在电脑上提供的功能，统一用设备形态判断，不用视口宽度：

- `web/src/utils/device.ts` 新增 `isHandheldDevice()`：UA 命中 `Android` / `iPhone` / `iPad` / `iPod` / `HarmonyOS` / `Mobile`，或存在原生桥 `window.__APP_NATIVE__` 即视为手持设备；`usePcOnly()` 返回它的取反。
- 不按宽度判：横屏手机宽 812，比不少平板还宽，按宽度会把手机当电脑；反过来把电脑窗口拖窄也不该丢功能。

### 前端

- `views/setting.vue`：`visibleGroups` 在手持设备上过滤掉 `SettingClient` / `SettingAi` / `SettingBangumi`，分组为空时整组不渲染；同时用 `watchEffect` 把直接输入地址进入这些分组的访问重定向回外观页，避免停在空白页。
- `views/[seriesId]/[name].vue`：同步入口的条件由 `settingsStore.syncAvailable` 收紧为 `pcOnly && syncAvailable`；手持设备上也不再调用 `settingsStore.ensure()`——该接口只接受本机来源，调了只会弹一次 403。

### 服务端

新增 `server/middlewares/local-only.ts`，注册在 `appToken()` 之后、`csrf()` 之前：先确认设备配过对，再谈这台设备能做什么。

- 规则表按「方法 + 路径」列出本机专属接口：`GET|PUT /data/settings`、`POST /data/settings/{ai,bangumi}/probe`、`POST /data/series/:id/bangumi/{match,preview,apply}`。
- 只读的 `GET /data/settings` 也拦：它回显的就是这两组配置，密钥虽已脱敏，模型名、代理地址、Bangumi 用户名仍在。
- 「本机」的判定比配对码接口更宽一点：回环地址，或源地址等于本机网卡的 IPv4。同一台电脑改用内网 IP 打开网页时源地址是自己的网卡地址，仍算本机，不能因为换个地址写法就被拒。

## 验证

- 新增 `test/server/local-only.test.ts`（10 条）：规则命中范围、回环 / 局域网 / 本机网卡地址三种来源、手机改设置与触发同步返回 403、手机读片库与改标题不受影响。
- 新增 `test/web/pc-only.test.ts`（9 条）：桌面与移动 UA、安卓壳 WebView、iPad 桌面 UA、原生桥优先于 UA、与视口宽度无关。
- 真实页面比对（Edge + playwright，桌面 1440 / 手机 375）：桌面设置菜单 5 项、`/setting/ai` 正常停留；手机只剩「外观、播放器」，直接访问 `/setting/ai` 被重定向到 `/setting/appearance`；桌面详情页有「同步 Bangumi」并发起 `GET /data/settings`，手机端按钮消失且一个该接口请求都没有。
- 全量 `vitest run` 78 文件 / 716 用例通过，`vue-tsc` 与服务端 `tsc` 通过，`web build` 通过。

## 已知限制

MuMu 模拟器访问宿主机时被 NAT 成 `127.0.0.1`，服务端会把它当成本机，所以在模拟器里验证不到 403；真机走局域网 IP 才会命中拒绝分支。界面隐藏这一层在模拟器里是有效的（UA 仍是 Android）。
