# 设置页「已配对设备」改成列表：认得出、撤得掉

## 改动

`components/setting/ClientSettingsCard.vue` 的「已配对设备」从一个数字 + 「清除」按钮，
改成逐台列表：

- 第一行：设备名（没有则「未知设备」）、`管理` 标记、配对时间 `YYYY-MM-DD HH:mm`
- 第二行：`平台 · 最近来源地址`，与配对时间相差超过一分钟再补 `最近 …`；右侧「撤销」
- 底部：`全部清除`（原来的全清语义不变）

撤销走 `DELETE /pair/devices/:id`，**二次确认**：撤销后那台手机立刻变成未配对，重新配对要
人跑到电脑前看码，误点一次的代价远大于一次确认。

## 三个实现细节

- **设备名是客户端上报的，不是服务端推断的**。浏览器配对时 `pairDevice()` 带上
  `describeBrowser(navigator.userAgent)`（Edge / Chrome / Firefox / Safari / Opera + Android /
  iOS / Windows / macOS / Linux）；安卓壳上报 `Build.MODEL`（`PairingClient.deviceName()`，
  厂商名已含在机型里时不重复拼）。识别不出来叫「浏览器」或「未知设备」，**不显示空白**。
- **UA 判断顺序不能改**：Edge 的 UA 同时含 `Chrome` 与 `Safari`，Chrome 的也含 `Safari`，
  必须从最具体的往下判；另外 Edge 三端标记不同（桌面 `Edg/`、安卓 `EdgA/`、iOS `EdgiOS/`），
  只写 `Edg/` 会把安卓 Edge 认成 Chrome（第一版就是这么错的，被单测抓到）。
- **`formatMoment()` 放 `utils/format.ts`**：设备列表要的是绝对时间（「3 天前」在排查
  「这个不认识的设备是不是昨天那台」时反而不好用），只到分钟、跨年不省略年份。

## 验证

浏览器（Edge headless，1440×900，真实开发服务 + 真实配对请求）读 DOM：

```
[ { name: 'WANG02',      scope: '管理', time: '配对于 2026-12-11 20:18', meta: 'Windows · 127.0.0.1' },
  { name: 'Pixel 7 Pro', scope: null,  time: '配对于 2026-12-11 20:18', meta: 'Android 15 · 127.0.0.1' } ]
```

点第二台的「撤销」→ 弹「撤销「Pixel 7 Pro」的配对？之后这台设备要重新输入配对码才能使用。」
→ 确认后发出 `DELETE /pair/devices/8fc108451a59868a`，行消失、剩 1 条、提示「已撤销该设备的配对」，
`pageerror` 与 `console.error` 均为 0。面板宽 380px、无横向溢出。

单测 `test/web/device-label.test.ts` 6 例：Edge 三端优先于 Chrome/Safari、安卓/iOS 的 Chrome
不误判成 Safari、Firefox、认不出时的兜底、`formatMoment` 补零与非法值。

## 未验证

安卓壳上报机型要重新打包 APK 才生效；这一条只做了代码层核对（按约定不启用模拟器）。
