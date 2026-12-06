# 搜索范围浮层与同步页脚的四处修正

- 日期：2026-12-06
- 模块：web
- 类型：修复
- 涉及模块：web

## 背景

对「搜索范围」做完整复查时发现四处不大的问题，都会让行为或文案与实现不一致：

1. `SyncDialog.vue` 给 `SearchScope` 传了 `variant="trigger"`，但组件从来没声明过这个 prop（历史版本的残留）。Vue 会把它当透传属性丢到 `el-popover` 上，成了一条永远不生效的 DOM 属性，读代码的人会以为这里有形态切换。
2. `SearchScope` 的 `defineModel` 默认值取 `BANGUMI_SEARCH_PAGES_MIN`，而 `useBangumiSync` 取 `DEFAULT_BANGUMI_SEARCH_PAGES`。现在两者都是 1，但「默认几页」成了两处来源，改一处就会不一致。
3. 浮层文案「每页 10 条，最多 50 条候选」会被读成候选总数。页数是**每个关键词**的，候选池 = 关键词数（系列标题 / 目录名 / 成员标题）× 每关键词条数，最多能到 150。
4. 匹配进行中，第一步的「生成预览」只按 `mappedCount` 判断禁用，而 `mappedCount` 来自上一轮的 `seasons`——映射还是旧值。此时点下去会在旧映射上并发跑一次预览，每季一次模型对齐，纯属白花 token 与时间。

## 实现要点

- 删掉 `variant="trigger"`（唯一一处使用）。
- `SearchScope` 的 model 默认值改用 `DEFAULT_BANGUMI_SEARCH_PAGES`，与 `useBangumiSync` 同一来源。
- 文案改为「每页 10 条，每个关键词最多 50 条」，并在 `web/AGENTS.md` 记下「必须写每个关键词」的理由。
- `describeSyncFooter()` 的 `preview` 按钮：`disabled: !mappedCount || matching`。

## 涉及文件

| 文件                                                     | 改动                                       | 原因                           |
| -------------------------------------------------------- | ------------------------------------------ | ------------------------------ |
| `web/src/components/detail/bangumi-sync/SyncDialog.vue`  | 去掉 `variant="trigger"`                   | 死属性，误导形态切换           |
| `web/src/components/detail/bangumi-sync/SearchScope.vue` | 默认值改共享常量；浮层文案加「每个关键词」 | 单一默认来源、文案不许歧义     |
| `web/src/utils/bangumiSync.ts`                           | `preview` 按钮在 `matching` 时也禁用       | 避免在旧映射上并发触发模型对齐 |
| `test/web/bangumi-sync.test.ts`                          | 页脚用例补一条断言                         | 锁住匹配中「生成预览」禁用     |
| `docs/modules/web/bangumi-sync.md`、`web/AGENTS.md`      | 文案规则与禁用原因                         | 约定更新                       |

## 行为变化与兼容性

- 交互行为只有一处可见变化：匹配进行中「生成预览」变灰（此前可点，点了会在旧映射上跑一次预览）。
- 浮层说明文案变长一点，宽度不变（236px，自动换行）。
- 其余纯清理，无接口与数据变化。

## 验证

- `pnpm exec vitest run test/web/bangumi-sync.test.ts test/server/bangumi-search-pages.test.ts`：56 个用例通过（web 41 + server 15）。
- `pnpm --filter web type-check`、`node scripts/check-vue-tags.mjs` 通过。
- 未验证：浏览器里看浮层新文案的实际换行（只改了文案，不改布局；236px 宽度下按既有样式换行）。

## 关联文档

- `web/AGENTS.md`「Bangumi 同步」搜索范围条目；
- `docs/modules/web/bangumi-sync.md`「搜索范围」「请求期间禁止关闭」小节。
