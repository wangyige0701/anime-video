# 首页定位提示跟随路由关闭；详情页收藏按钮不再报 undefined

- 日期：2026-12-06
- 模块：web
- 类型：修复

## 1. 定位提示只在首页显示

`views/index.vue` 进入时弹的「继续上次观看」是 `ElNotification`，挂在 body 上、10s 才自动消失。切到详情页后它继续留在新页面上，既挡内容也像是详情页自己的提示。

改动：

- **路由离开时立刻关闭**：新增 `onBeforeRouteLeave` 关闭当前提示句柄。选它而不是只靠 `onDeactivated`，是因为 `onDeactivated` 要等新路由组件加载完（详情页是分包）才触发，那几百毫秒里提示会跟着飘过去；`onDeactivated` / `onUnmounted` 保留作兜底。
- **异步回来时人已走开就不弹**：标题要等 `getSeriesDetail()`，用 `pageActive` 标记当前是否停在首页；已离开时 `notifyLocate()` 返回 `false`，既不弹也不写 `tippedId`，下次进首页还能提醒。
- **只关自己那一条**：`locate()` 原来用 `ElNotification.closeAll()`，会把同时开着的错误提示一起清掉，改成关自己的句柄。

## 2. 详情页 `seriesId` 警告

```
[Vue warn]: Invalid prop: type check failed for prop "seriesId". Expected String with value "undefined", got Undefined
  at <DetailCollect series-id=undefined >
```

详情页的 `series` 是 `{} as Series` 占位，数据回来前 `series.value.id` 是 `undefined`，而 `DetailCollect` 的 `seriesId` 是必填 `String`。组件契约本来就写着「详情数据还没回来时是空串，此时按钮不响应」，所以传 `series.value.id || ''`。

## 验证

用 Edge + playwright-core 在真实开发服务（3020 / 3021）上跑：

- 详情页控制台：修复前 1 条 `seriesId` 警告 → 修复后 **0 条**（`DetailCollect series-id=undefined` 不再出现）。
- 写入一条浏览记录后进首页：提示出现 1 条；点卡片进详情，提示在切页动画结束前消失，详情页稳定后为 **0 条**，且后续 2s 内不再冒出。
- 修复前后的删除耗时：只靠 `onDeactivated` 时约 900ms 才消失（等分包加载），加 `onBeforeRouteLeave` 后约 490ms（只剩 Element 自己的 300ms 淡出）。

`pnpm --filter web type-check`、`check-vue-tags`、`vitest run test/web`（378 例）通过。

## 备注

`web/AGENTS.md` 补了两条约定：提示只属于首页、离开即关且不要用 `closeAll()`；详情页 `series` 是空对象占位，传给子组件的 id 要给 `|| ''`。
