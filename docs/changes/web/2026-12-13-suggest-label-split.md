# 确认页「用条目名」候选与 label 左右分列

- 日期：2026-12-13
- 模块：web
- 类型：优化

## 背景

系列标题行下面是「用条目名」候选按钮。原来 label 与按钮同在一个 `flex-wrap` 容器里：窄屏或标题很长时，按钮会掉到 label 正下方，读起来像「用条目名」底下又长出一块按钮区，label 与按钮的从属关系反而看不清。

## 改法

`ProfileStep` 把候选拆成两列：

- `.suggest` 是横向 flex：`.suggest-label`（固定，不参与换行）在左，`.suggest-items`（`flex: 1`）在右；
- 换行只发生在 `.suggest-items` 内部，长标题仍按「按钮内部换行 → 按钮之间换行」处理，不截断、不加 `title`。

## 验证

- Playwright 实测（1440 宽、标题为长日文名）：label 盒子 `x=428 / right=472`，按钮容器 `x=480` 起，两个按钮并排在容器内；label 底边与首行按钮对齐。
- 截图 `sync-suggest-split.png` / `sync-per-series-main.png` 复核：label 在左、按钮在右，没有元素落在 label 正下方。
- `vue-tsc`、`check-vue-tags` 通过。
- 未验证：320–390 窄屏下的换行（逻辑是纯 flex，桌面已确认；移动端同一套规则）。
