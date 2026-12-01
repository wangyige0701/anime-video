# 详情页移动端只读化与信息区排版修正

## 背景

上一版把详情页重新排过，但手机上仍保留着完整的编辑能力：标题、季/集标题、简介、状态、
类型、上线时间、集类型标记、图片排序，全是「点了就写库」的入口。手机上误触一次，
可能把整季标成「已完结」，或者在滑动时把某一集标成特别篇。

同时上一版的信息区排版有几个实际问题：

- 状态、上线时间、类型三行的行高不一致，标签与值的基线也对不齐；
- 状态用胶囊呈现，比文字高出一截，看起来像一个能点的按钮；
- 上线时间的标签与值同色，整行糊成一片；
- 简介折叠按 `line-height × 6` 算高度，但 `line-height` 是 `normal`，
  `getComputedStyle` 只返回字符串「normal」，退回字号猜测后不是行高整数倍，
  **最后一行被切掉半个字**。

## 改动

### 移动端只读

统一用 `usePcOnly()`（设备形态判定，不是宽度），DOM 层面直接不渲染入口，而不是只做禁用态：

| 位置 | 处理 |
| ---- | ---- |
| 系列标题 / 季标题 / 集标题 | `:disabled="!pcOnly"` + `:show-edit-icon="pcOnly"` |
| 简介 | 编辑按钮 `v-if="pcOnly"`，编辑器 `:disabled` 一并收紧 |
| 状态 | popover `:disabled`，删除按钮不渲染 |
| 类型 | popover `:disabled` |
| 上线时间 | popover `:disabled`，重置按钮不渲染 |
| 集类型标记（+特别篇） | 整个标签 `v-if="pcOnly"` |
| 图片排序 | 管理按钮 `v-if="pcOnly"` |
| 季/集拖拽 | 手柄此前已隐藏；没有手柄 vuedraggable 不会响应 |

配套的指针样式也收掉：移动端 `.detail-status` / `.detail-date` / `.detail-types` 与
`.types-container` 都改成 `cursor: default`，并去掉类型标签的悬停底色——否则点上去毫无反应，
却一直在暗示「你可以点」。

### 信息区排版

- 状态、上线时间、类型各占一行（`flex: 1 1 100%`），标签与值同行、`min-height: 24px` 保证三行等高。
- 状态改成纯文本：去掉胶囊底色与边框，只保留状态色 + 500 字重。
- 标签颜色从 `l-8` 退到 `l-6`，与值拉开层次。
- 类型标签在标签右侧换行，左对齐（不居中）。
- 海报 96 → 116px。

### 折叠高度

改成实测行高：用 `Range.getClientRects()` 取相邻两行的顶边差，单行时退化为行框高度，
再 `Math.floor(lineHeight) × 6` 向下取整到整行。`27.17 × 6 = 163.02` 取 163 仍会差半个像素，
floor 后一定不会切到字。

## 清理（本轮新增里已无用的部分）

| 位置 | 删除内容 | 原因 |
| ---- | -------- | ---- |
| `DetailStatus` | 窄屏 `.del-btn` 的静态定位、`.status-container { position: relative }` | 删除按钮在移动端不再渲染，定位规则成了死代码 |
| `DetailStatus` | `device.coarse-pointer` 下给 `.kind` 常显 | 集类型标签移动端不渲染，只有 PC 触屏需要，规则本身保留在 `DetailSeason` |
| `DetailDate` | `.date-container .reset { margin-left: 0 }` | 重置按钮不渲染，为它让位没有意义 |
| `DetailDescription` | `mask-image` 渐隐 | 高度修准后不需要遮罩，渐隐反而让人以为文字被裁 |
| `scss/mixin/device.scss` | `@use 'sass:math'` | 未使用 |

另外补上 `DetailDate` 缺失的 `.detail-date { min-height: 0; padding: 0 }`——
桌面给「标题 + 值」两行留的 45px，在窄屏一行里就是一块空白。

## 验证

移动端（375×812，Android UA）：

- 标题编辑图标 0、集类型标记 0、图片排序按钮 0、状态 popover 点击不弹（`popoverOpened: 0`）；
- 状态背景 `rgba(0,0,0,0)`、pointer 为 `default`；
- 信息区 199×136（三行）、海报 116×204、简介 `327` 宽整行、折叠 6 行整、`--collapse-height: 126px`（6×21）。

桌面（1440×900）逐项复核未被影响：

- 标题编辑图标 1、集类型标记 8、状态底色 `rgba(117,214,156,0.12)`、pointer 为 `auto`、popover 可弹；
- 信息区 780×121、海报 220×360、简介 `max-width: 980px`、`.body` 无 `max-height`（不折叠）。

`vue-tsc`、`web build` 通过；全量 `vitest` 78 文件 / 716 用例通过。

## 已知取舍

- 手机上完全无法编辑与排序，包括「把某集标成特别篇」这种轻量操作；后续若要做，
  建议按「长按进入编辑模式」一次性开放，而不是逐项加回入口。
- 简介折叠固定 6 行，与字号无关；桌面不折叠。
