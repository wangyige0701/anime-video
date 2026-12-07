# 悬浮工具组、文案改名与星期分组

## 背景

上一批的入口是顶栏按钮 + 详情页行内按钮，文案叫「新建系列 / 新建季」。两处问题：

1. 文案把流程说反了——抽屉里先看到的是一排**来自 Bangumi 的作品**，用户是在挑哪一部，不是在新建一个空目录；详情页那个动作本质是「给这个系列再加一个季节点」。
2. 两个平行按钮各自杵在页面里，和已有的「回到顶部」不是一套东西。

其次，候选列表是一整片没有结构的网格；用户找「周三更新的」只能自己数。

## 改动

### 1. 文案

- 首页：「添加动画」，抽屉标题「选择动画」。
- 详情页：「添加季」，抽屉标题「添加季」。
- 标题与按钮刻意不同：按钮说动作，标题说抽屉里是什么（可挑选的动画信息列表）。

### 2. 悬浮工具组（`components/common/FloatingTools.vue`）

- 右下角主圆形按钮，点开后向上依次弹出「添加动画/添加季」与「回到顶部」（胶囊文案 + 圆钮）。
- 主按钮的加号旋转 45° 变成关闭；子项按 `--delay` 错开上浮，回弹曲线 `cubic-bezier(.34,1.56,.64,1)`。
- 只有「回到顶部」可做时分（手机、只读设备、不能添加的页面）**不做展开**，直接还原成原来的单一按钮——一个动作的「展开」是多余的一次点击。
- 原 `BackToTop.vue` 与 `library/CreateEntryAction.vue` 删除；「添加」动作用 `utils/createEntry.ts` 的注册表：页面 `useCreateEntryAction()` 注册文案与回调，`App.vue` 的工具组只读结果，卸载自动注销。
- 位置、`--filter-sheet-h` 避让与窄屏偏移沿用原回到顶部的那套值。

### 3. 按放送星期分组

- 服务端 `discover.ts` 新增 `weekdayOfDate()`：首播日期 → 1（周一）…7（周日）。Bangumi 的搜索/详情不保证返回放送星期，而首播日期就是第一集播出日；未定档或格式非法返回 `undefined`。
- `BangumiCandidateView` / `BangumiSubjectDetail` 增加 `airWeekday`，前端类型同步。
- 抽屉结果区按周一…周日 + 「未定档」分组：每组「周X + 渐隐线 + N 部」，顶部一排「一 二 三 四 五 六 日」胶囊吸顶，点击 `scrollIntoView` 平滑跳转，空星期置灰。

### 4. 多行截断的兼容分支

`clamp.lines()` 增加 `@supports (-webkit-line-clamp: n) and (not (line-clamp: n))` 分支：实测当前 Edge 的 `CSS.supports('line-clamp','2')` 为 false，而构建链不会为它生成前缀，只写标准属性会退化成无省略号的硬截断。分支只在不支持标准属性的环境启用前缀写法，其它属性（`user-select`、`backdrop-filter`）仍然不手写前缀。

## 行为变化

- 首页与详情页不再有独立的「新建系列 / 新建季」按钮。
- 候选列表默认按星期分段，跳转条吸顶。
- 截断在旧 WebView 上重新带省略号。

## 验证

- `pnpm --filter web type-check`、`pnpm --filter web build`、`node scripts/check-vue-tags.mjs` 通过。
- `pnpm exec vitest run test/server/bangumi-discover.test.ts`：17 例通过（新增星期推算 3 例）。
- Edge 截图：工具组展开/收起、抽屉标题「选择动画」、7 个分组 + 7 个跳转胶囊、分组标题与分隔线正常；`getComputedStyle` 确认截断高度 36px（两行）。
