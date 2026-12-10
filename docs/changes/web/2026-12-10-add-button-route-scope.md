# 「添加」按钮只在真正登记过的页面出现

## 问题

截图里收藏、历史、设置页右下角都挂着「添加动画」——只有首页才该有它（详情页是「添加季」）。

根因在 `utils/createEntryRegistry.ts` 的取值方式：注册表按页面分条登记，但读取时只看
**栈顶**。首页在 `keep-alive` 白名单里，切走时组件只是被**挂起**（`onDeactivated`），
不会走 `onUnmounted`，它那条「添加动画」一直留在栈里；收藏 / 历史 / 设置 / 搜索这些页面
**根本没登记过**，于是 `topAction()` 就返回了栈顶那份别人的动作。

## 做了什么

登记里加上「自己属于哪个路由」，读取时只认与当前路由同名的那条：

- `CreateEntryRegistration` 增 `route: string`；`putRegistration()` / `topAction()` 都带路由名。
- `createEntryAction`（模块级 computed）换成 `useCreateEntryActionState()`：要在 `setup` 里
  拿 `useRoute()`，computed 依赖 `tick` 与 `route.name`，切页或重新登记都会重算。
- `runCreateEntry(route)` 显式接收路由名；`App.vue` 用同一个 `routeName` computed 传参。
- **路由名在 `setup` 时取一次**（`ownRoute`），不在 `put` 里读当前路由。

最后这条是关键，也是改完第一版仍能复现的原因：`watchEffect` 是 pre-flush，首页切走时它会
**先于** `onDeactivated` 重跑一次，此刻读到的已经是新路由名——首页的按钮被登记到「收藏」
名下，第一次切页照样看得见，第二次才消失（用户实测反馈）。取一次就等于「这个组件只为
它挂载时那个路由负责」，也顺带让 `put` 不再依赖路由变化。

没登记的页面（收藏 / 历史 / 设置 / 搜索 / 季详情）因此恒为 `null`，悬浮工具不渲染按钮。
这是**失败关闭**的方向：将来新增页面若忘了登记，最多是没有按钮，而不是长出一个别人的按钮。

## 验证

Edge 实测（headless，1440×900，dev `localhost:3021`），逐路由读 `.action-add`：

| 路由 | 添加按钮 |
| --- | --- |
| `/`（Index） | 「添加动画」 |
| `/collect` | 无 |
| `/history` | 无 |
| `/setting/download`、`/setting/appearance` | 无 |
| `/season/…` | 无 |
| `/<seriesId>/x`（Detail） | 「添加季」 |

**切页序列**（验证 keep-alive 时序）：首页 → 收藏（按钮立即消失）→ 首页（回来）→ 详情
（「添加季」）→ 浏览器返回到首页（「添加动画」），页面无 error。

单测 `test/web/create-entry.test.ts` 更新为带路由名的语义，并新增两例：
「没登记的页面拿不到别页的动作」（Collect / History / SettingDownload 均为 `null`）、
「路由名变化时只认新路由那条」。7 个用例通过；`vue-tsc`、`check-undefined`、`check-vue-tags` 通过。

## 已知边界

路由名口径是 `route.name`。若将来某个页面用同一个路由名承载多种上下文、各自要不同的按钮，
需要回到「按 owner + 路由」再细分；当前只有 Index / Detail 两类，用不上。
