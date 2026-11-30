# 设置页新增「客户端」分组

## 背景

配对码与下载入口原本只打算放在托盘面板里，但面板是 GPUI 项目：本机缺少可用的资源编译工具链（`winresource` 会调用 `reg.exe` 定位 Windows SDK，而该程序被环境策略禁止启动），面板改动无法编译验证。网页设置页能完整验证，于是先把「看配对码、下安装包」这件事落到网页上——从使用角度看，PC 用户在浏览器里完成这一步同样自然。

## 做法

- `web/src/api/pairing.ts`：`getPairingCode` / `getPairingStatus` / `resetPairing`，路径基于 `ServerRoot.PAIR`，不硬编码 `/pair`。
- `web/src/components/setting/ClientSettingsCard.vue`：
    - 配对码大字显示 + 剩余时间（按服务端返回的 `expiresAt` 计时，不按本地时长递减）；
    - 「重新生成」重新拉码，「清除」清空全部已配对设备；
    - 底部「打开下载页」用相对路径 `/download/`，与页面同源，换端口不用改；
    - 非回环访问 `/pair/code` 会 403，卡片按「不可用」降级（显示 `------`），不弹错——这一页本来就只该在电脑上看。
- `web/src/views/setting/client.vue` + 设置导航新增「客户端」（`Cellphone` 图标）。

## 为什么不做成「输入配对码」的地方

配对码是给**手机**用的：电脑负责显示，手机负责提交。让 PC 页面也能输入码，等于给「别人拿着码在电脑上配对」开了一个没有意义的口子。所以这一页只有展示与清除。

## 验证

`vue-tsc` 通过、`vitest` 674 条通过、`web build` 通过（同时重新生成 `typed-router.d.ts`，`SettingClient` 进入路由类型）。

未做视觉验证：本轮没有启动服务，卡片在真实浏览器里的排版需要打开「设置 → 客户端」确认。接口侧的实际响应已在上一批的端到端脚本里验证过（`/pair/code` 200、`/pair/status` 带 `tokenCount`、`/pair/reset` 返回 `revoked`）。
