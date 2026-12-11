# 复查收尾：注册表命名与设置页两个边界

## 1. `topAction` 改名 `actionForRoute`

「按路由名归属」那次修复只改了行为，名字还叫 `topAction`、注释还写着「栈顶回落成首页那条」。
现在取值是**按路由筛**（`filter(route === ...)`），跟栈顶没有任何关系，留着这个名字会让下一个
改动按栈顶语义去推。一并处理：

- `topAction()` → `actionForRoute()`（`web/src/utils/createEntryRegistry.ts` + 单测）
- `stack` 的注释重写：保留「为什么不能是单槽位」（keep-alive 不重新挂载）与
  「为什么不能读自己写的响应式值」（`triggerRef`），删掉「栈顶」这套已废弃的说法
- `putRegistration()` 注释里的「移到栈顶」改成「排到末尾（同路由取最后一条时就是它）」
- `routeNameOf()` 改为导出，`App.vue` 的 `routeName` 直接复用它——两处原本各写一遍
  `typeof route.name === 'string'`，迟早会有一边忘了同步

行为无变化：单测 7 例（含「没登记的页面拿不到别页动作」「路由名变化只认新路由」）全过；
浏览器回归 首页 → 收藏 → 首页 → 详情 → 返回首页，`.action-add` 依次为
添加动画 / 无 / 添加动画 / 添加季 / 添加动画，无 `pageerror`。

## 2. 设置页「已配对设备」的两个边界

| 问题 | 现象 | 改法 |
| --- | --- | --- |
| 撤销按钮只禁用自己那行 | 撤销进行中仍能点别的行的撤销，两个 `DELETE` 并发 | `:disabled="!!revokingId"`，一次只允许一个撤销在飞 |
| 「全部清除」按列表长度置灰 | `GET /pair/devices` 失败（或配对已关闭被 403）时 `devices` 为空，按钮点不动，可服务端其实还有 token | 判据改成 `!devices.length && !tokenCount` |
| 计数与列表自相矛盾 | 状态接口报「已配对 2 台」，列表却显示「暂无已配对设备」 | 列表为空但计数非零时给出「暂时读不到设备列表（配对已关闭或请求失败）」 |

没有新增接口、没有改权限逻辑，全部是展示层判据。

## 验证

- 单测 `test/web/create-entry.test.ts`(7) + `test/web/device-label.test.ts`(6)、
  `test/server/pairing.test.ts`(28) 全过
- `vue-tsc`、`check-undefined`(552 文件)、`check-vue-tags`、`pnpm --filter web build` 通过
- 浏览器回归：设备列表空态渲染正常（面板 380×57，无横向溢出，`pageerror` 0）、添加按钮切页序列正确

## 未验证

- 安卓壳上报机型（`PairingClient.deviceName()`）未真机验证，需重新打包 APK；本机没有 JDK，
  `compileDebugKotlin` 也无法单独跑，属代码层核对。
