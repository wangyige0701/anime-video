# 详情页参数变化时重建视图，修复返回后仍显示上一部作品

## 背景

从系列 A 详情页进入搜索页，再点开系列 B（搜索页卡片带 `replace`，历史为 `A → B`），物理返回应回到 A 详情页，但页面仍显示 B 的标题、图片与剧集；季详情页在两个季之间前进/后退也有同样问题。

根因是系列详情与季详情各自只对应一个路由记录，参数变化时 Vue Router 默认复用同一组件实例：`setup` 只执行一次，`seriesId` / `seasonId` 在 setup 阶段读取后不会重新触发数据加载，因此页面内容停留在离开时的资源上。搜索页与首页是不同的路由记录，离开 A 时组件确实卸载了，所以「A → 搜索 → B」的进入方向看起来正常，只有 B → A 这种同路由记录回退会暴露。

## 修改

- 新增 `web/src/router/view-key.ts` 的 `viewKeyOf(route)`：系列详情返回 `detail:<seriesId>`，季详情返回 `season:<seasonId>`，其余页面返回 `undefined`。
- `App.vue` 的 `<component :is="Component">` 绑定 `:key="viewKeyOf(viewRoute)"`：
  - 同一部作品内只改末段标题名（系列改名、季详情页自动纠正占位标题的 `router.replace`）key 不变，不会重复拉取；
  - 切换到另一系列 / 另一季时 key 变化，旧实例正常卸载（含 `onBeforeUnmount` 清理）并重新挂载、按新参数加载；
  - 其他页面保持无 key 的原有行为，首页仍在 keep-alive 白名单内。
- 新增 `test/web/view-key.test.ts` 覆盖上述三种情况。

## 验证

- `pnpm --filter web type-check`：通过。
- `pnpm exec vitest run test/web/view-key.test.ts`：1 文件 3 用例通过。
- 未做真机物理返回验证（按项目约定不做 adb 验证）。

## 关联文档

- `web/AGENTS.md`、`docs/modules/web/search.md`
