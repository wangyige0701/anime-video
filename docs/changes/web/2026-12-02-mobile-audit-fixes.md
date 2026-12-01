# 移动端改动复盘：事件泄漏、跨页触底锁、iPad 判定与注释腐化

对 `58f201c~1` 以来 39 个文件的移动端改动做了一遍通读 + 浏览器实测，只修真实存在的，
查过但确认没问题的列在最后，没有改动。

## 一、修掉的问题

### 1. `IndexList` 的事件监听从不解绑

`endReachedEmitter.on('endReached', …)` 与 `refreshEmitter.on('series', …)` 都是内联箭头函数，
没有对应的 `off`。首页被 keep-alive 缓存所以看不出问题，但**搜索页每次进入都会新建一个
`IndexList`**，监听器在组件销毁后仍然挂着，继续持有 `page` / `datas` / `status`：

- 进出搜索页 N 次，同一事件就有 N+1 个监听；
- 它们响应的是已卸载组件的闭包，滚到底会对着不存在的列表翻页、发请求。

改成具名函数 + `onScopeDispose` 解绑，与 `IndexFilterDate` 里已有的写法一致。

### 2. 触底锁跨页面残留

上一轮加在 `App.vue` 的 `endReachedLatched` 是模块级状态，只在「滚动事件里发现不在底部」时
才复位。若新页面一打开就贴在底部（内容不足一屏、路由切换时滚动位置还没归零），不会产生那次
复位事件，锁会一路带到下一页——那一页再怎么滚到底都不加载。

补一个 `watch(() => route.fullPath)` 复位。

### 3. iPad 被当成电脑，仅限电脑的入口漏到平板上

`isHandheldDevice()` 只看 UA 关键字。iPadOS 13 起 Safari 默认发送桌面 UA
（`Macintosh; Intel Mac OS X 10_15_7`），UA 里根本没有 `iPad` 这个词，于是平板上会渲染出
配对码、AI / Bangumi 配置、Bangumi 同步——点开只会在服务端的 `local-only` 校验上失败。

补一条判定：UA 含 `Macintosh` 且 `maxTouchPoints > 1` 视为手持设备。
Mac 没有触摸屏（0），Windows 触屏本的 UA 不含 `Macintosh`，都不会误判。
新增 2 条单测（iPad 桌面 UA → 手持；Mac → 电脑）。

### 4. 详情页「展开全部」点击区只有 20px 高

`DetailDescription` 的 `.toggle` 是 `padding: 4px 0` 的文字链，实测 48×20。
手机上抬到 `min-height: 32px` 并垂直居中（实测 32）。

### 5. 注释与实现不符（三处）

- `DetailMetadata` 的窄屏注释写「状态与上线时间并排一行」，实际代码是三块各占一整行
  （`flex: 1 1 100%`），同一段里两句话自相矛盾；
- `views/index.vue` 的 `--filter-bar-inset: 8px` 旁写「比列表内容再宽 12px」，实际是左右各宽 8px；
- `DetailDescription` 的 `measure()` 里同一件事（为什么不能用 `getComputedStyle` 读行高）
  写了两段几乎重复的注释。

### 6. 零碎的样式残余

- `DetailStatus` 的 `.status-item` 有两条 `&.status-id-4`，第二条只重复了 `--color`；
- `VideoController` 的 `.el-icon:not(.no-hover):hover` 里的 `no-hover` 类在整个仓库里没有任何
  地方添加过（来自更早的 `4abf207`），`not()` 恒为真；
- `[name].vue` 的 `.description-block` 基础规则里留着 `margin-bottom: 26px`，但该元素只在窄屏
  渲染（模板 `v-if="isMobile"`），桌面永远用不到；把间距并进 `device.mobile` 块。

## 二、查过、确认没问题（未改动）

| 项 | 结论与依据 |
| --- | --- |
| 三处 `@include device.coarse-pointer`（`.manage` / `.kind` / `.del-btn`） | **看似死代码但有用**：手机上这些元素由 `pcOnly` 控制不渲染，可这条规则是给「触屏电脑」的（Windows 平板模式下 `(hover: none)` 成立、`pcOnly` 仍为真）。删掉会让排序入口、集数标记、状态删除在触屏本上永远不可见。只把注释改成写明这个边界 |
| 详情页「全部关闭」与「回到顶部」两个 42px 圆钮 | 实测 (317,636)-(359,678) 与 (321,702)-(363,744)，垂直间隔 24px，**不重叠** |
| `--filter-sheet-h` 会不会把别的页面的回到顶部按钮抬高 | SPA 切到历史页时该变量被写成 `0px`（keep-alive 元素离场触发 observer），按钮落回标签栏上方，不存在残留 265px |
| 首页筛选栏高度与回到顶部间距 | 收起 40 / 展开 265，按钮底边始终在栏顶上方 12px |
| 375 / 768 / 1440 三档、首页·设置·历史·收藏四页横向溢出 | `scrollWidth == innerWidth`，无溢出元素 |
| `Search` 的 `max-width: 100%` 是否泄漏到桌面 | 已在 `02a74d9` 收进 `device.mobile`，桌面搜索框仍是 450px |
| `IndexFilterOptions` 紧凑版残留的 `::after` 渐隐 | 保留有效：桌面缩窗口到紧凑版面时 `expandable` 可能残留 true，那条 `display: none` 正是为它准备的 |
| 时间轴单指划选与页面滚动的冲突 | 触摸滚动开始后浏览器派发 `pointercancel`，划选会被取消；这是「刻度条同时要支持划选」的固有取舍，未改 |

## 三、验证

- `vue-tsc`、`web build` 通过；全量 **79 文件 / 725 用例**通过（新增 2 条 iPad 判定）；
- 375×812（触屏）/ 768×1024 / 1440×900 实测：
  - 375 首页栏 302×40 居中、展开 265×46 标签，详情页简介整行 327 宽、`toggle` 32 高；
  - 1440 首页栏 1250×62、46 个标签、无收起按钮，详情页简介仍在信息列（450, 780 宽）；
  - 首页滚到底 40 → 80，SPA 切历史页再返回列表保留，console 无报错；
  - 搜索页往返两次后无监听残留导致的多余请求。
