# 只读设备不再渲染编辑入口：前端补一层权限门

## 问题

配对码分权（`2026-12-02-pairing-scope`）之后，局域网设备可以只拿到只读 token，服务端也会拒掉它的写请求。但前端并不知道这件事：

- 详情页的标题、简介、类型、上线时间、状态、季集标题、集类型标记、拖拽排序、图片排序；
- 首页的「同步视频库」按钮、拖动卡片把两个系列合并、合并面板里的「脱离」；
- 设置页的「客户端 / AI 接口 / Bangumi」三个分组。

这些入口全按 `usePcOnly()`（设备形态）判断，只要是一台电脑就统统渲染出来。于是只读设备上会出现一屏按钮，点下去一步一个 403，提示还是「请用管理码重新配对」——用户得先点一次才知道自己没有权限。

## 改法

新增 `web/src/utils/permission.ts`：

| 导出                        | 含义                                                           |
| --------------------------- | -------------------------------------------------------------- |
| `allowsManage(scope)`       | 纯函数：只有明确拿到 `read` 才拒绝                             |
| `setPermissionScope(scope)` | 写入当前档位（来自 `/pair/status`）                            |
| `ensurePermission()`        | 启动时拉一次，重复调用只发一个请求，失败允许下次重试           |
| `useCanManage()`            | 是否管理员（不限设备形态）                                     |
| `useEditable()`             | **电脑形态 且 有管理权限**，替代各组件原来单独的 `usePcOnly()` |

几个决定：

- **未知按可管理处理**。`scope` 初始为 `null`，请求失败也保持 `null`。本机访问恒为管理员，一次状态请求失败不该让电脑上的用户失去编辑入口；真没权限时服务端仍然是最终裁判。副作用是只读设备上可能有极短的一瞬按钮在场，比「本机被误锁成只读」轻得多。
- **`useEditable` 不是 `useCanManage`**。手机即使配了管理码也不给编辑：这些操作是为大屏设计的，服务端的 `localOnly()` 也只放行「本机 + 管理 token」，手机上本来就有一半操作会失败。分开两个函数是为了让「设备形态」与「权限」这两件事在调用点能看清楚。
- **启动时立即拉**。`App.vue` 的 `onBeforeMount` 里 `void ensurePermission()` 与首次数据请求并行，避免详情页先渲染出一批注定失败的入口再收起。
- 首页的合并是**拖拽**触发的，没有按钮可藏，于是在 `onPointerDown` 里直接不开启拖拽；只读设备上卡片就是普通链接。

`utils/device.ts` 的 `usePcOnly()` 保留，语义收窄为「只看设备形态」，仍被 `permission.ts` 与不涉权限的地方使用。

## 改动点

| 位置                                  | 之前                                              | 现在                                   |
| ------------------------------------- | ------------------------------------------------- | -------------------------------------- |
| `components/detail/*`（6 个）         | `usePcOnly()`                                     | `useEditable()`                        |
| `views/[seriesId]/[name].vue`         | `usePcOnly()`（标题编辑、Bangumi 入口、设置预取） | `useEditable()`                        |
| `views/setting.vue`                   | `usePcOnly()` 决定管理分组可见性                  | `useEditable()`                        |
| `components/common/GlobalActions.vue` | 刷新按钮常显                                      | `useCanManage()` 为 false 时整块不渲染 |
| `components/index/IndexList.vue`      | 指针按下即准备拖拽合并                            | 无管理权限时直接返回                   |
| `components/index/SeriesCard.vue`     | 成员面板里的「脱离」常显                          | 无管理权限时不渲染，成员列表仍可查看   |

注释一并改口径：原来写「手机端不渲染」，现在这些位置还有「只读配对的电脑」这一种情况。

## 验证

`test/web/permission.test.ts`（6 条）：

- `allowsManage` 三态：`read` 拒绝、`admin` 放行、`null` 放行；
- `useCanManage` 随档位切换；
- 电脑 + 只读 → `useEditable` false，电脑 + 管理员 → true；
- 手机 + 管理员 → `useCanManage` true、`useEditable` false；
- `ensurePermission()` 并发三次只发一个请求，结果写入档位；
- 首次请求失败保持可编辑，且下一次调用会重试（第二次成功后收敛为只读）。

`vue-tsc --build` 通过，全量 `vitest` 81 文件 / 754 用例通过。

本机（回环）访问时 `/pair/status` 返回 `scope: 'admin'`，编辑入口与改动前一致，桌面视觉无变化。
