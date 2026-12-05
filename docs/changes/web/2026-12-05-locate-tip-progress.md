# 首页定位提示：补上倒计时进度条

## 现象

「继续上次观看」通知只有文字和「定位」按钮，10 秒后直接消失，没有任何剩余时间提示；用户不知道它什么时候会关。

## 能力确认

Element Plus 从 **2.14.0** 起给 Notification 增加了 `progress` 属性（`Boolean | Object`，对象按 `ElProgress` 的 props 展开）。当前项目是 `2.14.5`，源码里已有：

- `.el-notification__progress` 绝对定位在底部（`bottom/left/right: 0`），内部渲染 `ElProgress`（`showText: false`、`strokeWidth: 3`）；
- 百分比按 `duration` 每 100ms 递减，`pauseOnHover` 默认 `true`，悬停时与关闭计时一起暂停、移出后按剩余时间续跑；
- 组件卸载/关闭时整块移除，不需要额外清理。

默认配色是 Element 的 `--el-color-primary`（蓝）+ `--el-border-color-lighter`（浅灰），放在深色主题里是一条突兀的亮线，所以样式要覆写。

## 改法

**调用**（`web/src/views/index.vue`）：

```ts
progress: { strokeWidth: 3 },
```

不加 `pauseOnHover`：默认就是 `true`，自己再监听鼠标事件只会和组件里的计时打架。

**样式**（`web/src/assets/elements/notification.scss`，作用域 `.index-locate`）：

- 进度条内缩：`left/right: 10px`、`bottom: 7px`，`3px` 高、`2px` 圆角。贴到最外沿会和卡片那条 1px 描边连成一条线，读起来像描边而不是进度；
- 轨道 `rgba(255,255,255,.14)`、圆角 2px；
- 进度部分用主题渐变 `l-2 → l-6` + `primary` 70% 的光晕，五套主题自动跟随；
- 通知底部补 `padding-bottom: 20px`：默认 14px 时窄屏按钮离进度条只剩 4px。

## 验证（真实媒体库，1920×900 / DPR 2）

- **倒计时**：出现后 0.3s 读到 `width: 95.94%`，4s 后 `55.95%`，与 10s 线性一致；
- **悬停暂停**：鼠标进入后 2.2s 百分比停在 ~53–55%（不悬停会掉到 ~31%）；移出 1.6s 后降到 `38.03%`，约为剩余时间正常续跑；
- **自动关闭**：10.4s 后 DOM 中 `.el-notification` 数量为 0；
- **点「定位」**：点击后 0.6s 通知元素被移除（`exists: false`），滚动定位行为不变；
- **五主题**：进度条渐变分别为紫 `rgb(136,113,255)→rgb(189,176,255)`、蓝 `rgb(68,135,206)→…`、青 `rgb(49,154,138)→…`、粉 `rgb(209,92,141)→…`、橙 `rgb(200,121,56)→…`，轨道均为 `rgba(255,255,255,0.14)`；
- **间距**：桌面按钮距进度条 18px、标题距 10px；390 宽下 10px / 12px；320 宽下 18px / 10px，均无溢出；
- 手机 390×844：进度条宽 `366-20=346px`，贴齐卡片内边距，未被圆角裁切；
- `vue-tsc`（`progress` 类型通过）、`check-vue-tags`、813 个用例、`git diff --check` 全部通过。

## 备注

没有自己写 CSS 动画：Element 的进度条按真实计时更新（含暂停/续跑），自己再写一条 `@keyframes` 会和关闭时机对不上，悬停也停不住。
