# 组件库全局样式封装

Element Plus 的主题适配只允许发生在 `web/src/assets/elements/` 这一层。页面与业务组件负责布局，不负责组件库的配色、字号与描边。改这三类东西时先看这里有没有对应文件，没有就新增一个并登记到 `elements.scss`。

## 1. 职责边界

| 层                               | 负责                                                    | 不负责                       |
| -------------------------------- | ------------------------------------------------------- | ---------------------------- |
| `web/src/assets/root.scss`       | 主题色阶生成、`--el-color-primary` 系列映射、字体与选区 | 单个组件的形态               |
| `web/src/assets/elements/*.scss` | 单个组件的默认变量 → 主题梯度的映射、默认尺寸与形态     | 业务排版（padding/结构/gap） |
| `web/src/assets/elements.scss`   | 汇总入口，新增组件必须在这里登记                        | —                            |
| 页面 / 业务组件的 `<style>`      | 自己的盒子模型、间距、栅格、内容排版                    | `--el-*` 变量覆盖            |

判断标准很简单：**换一个使用该组件的地方，这段样式还要不要？** 要，就属于全局层。

## 2. 为什么必须集中

Element Plus 的默认变量按亮色主题取值：

- `--el-fill-color-blank` 是白色（输入框、勾选框、默认按钮的底）；
- `--el-text-color-primary` 是近黑；
- `--el-bg-color-overlay` 是白色（下拉、弹层）。

只有少数组件（`el-input`、`el-segmented`、`el-popover`）在项目里被单独适配过，其余组件在深色界面上会露出亮斑。逐个页面覆盖会带来两个后果：同一个组件在不同页面长得不一样；改一次配色要翻遍所有页面。

### 下拉菜单（`el-dropdown`）

`assets/elements/dropdown.scss`：菜单面板与 `el-select` 同一个病——`--el-bg-color-overlay` 是白色，箭头描边单独取 `--el-border-color-light`。菜单挂在 `body` 上（teleport），业务组件里写 `:deep()` 命中不到，只能在全局层改一次：面板底色 `d-5`、描边 `l-3`、条目文字 `l-8`（14px→13px、28px 行高、4px 圆角），hover/focus 换 `d-3` + `l-9`。抽屉「更早年份」下拉与季标题行「新增」下拉共用这一套。

### 分段选择器（`el-segmented`）

`assets/elements/segmented.scss` 把它统一成**深色内凹槽 + 主题色实底滑块**，PC 与手机共用一套视觉：

- 轨道 `rgba(0,0,0,.3)` + 内侧 1px 亮描边。原先用 `d-3` 主题梯度，只比过滤栏底色暗一档，整组控件像浮在栏上的几粒文字；轨道压暗后滑块立得起来，未选中项也有了参照物。**不要再压到 0.4 以上**：整条槽会变成黑条，比控件本身更抢眼（用户反馈「太过了」）。
- 滑块 `primary` + 白字 + 内侧 28% 白环 + 轻投影；`--el-segmented-padding: 2px` 给槽壁留缝。**不加粗**——13px 中文加粗会显得拥挤。
- PC 的 small 尺寸抬到 `min-height: 28px` / `font-size: 13px`：组件默认 24px 扣掉内边距只剩 18px 滑块，中文挤在中间很局促；也不需要抬到 30px 以上，那样像一颗大按钮。
- 标签 `line-height: 1.2`：组件默认 `normal` 时标签盒比字形高，父级 flex 居中后看起来偏下，固定 1.2 倍行高让文字在滑块里上下居中。
- 未选中文字提亮到 `l-9`：轨道变深后压一档会发灰，看不出有哪几个选项。
- **自定义属性里的颜色函数必须 `#{}` 插值**：`--x: rgba(#000, .3)` 会被原样输出成非法值，浏览器丢掉后轨道直接透明（踩过一次）。

窄屏首页那条紧凑分段条（`IndexFilterBar` 的 `.bar-compact`）是自己写的按钮组，参数与这里保持一致（轨道/滑块/字色），改其中一处要同步另一处。

另有一类组件**必须**在全局层处理：`el-dialog`、`el-select` 的下拉、`el-popper` 全部 `append-to-body`，页面里的 `scoped` 样式根本命中不到，只能写在非 scoped 块里——既然如此，就写一次给所有页面用。

## 3. 变量语义

`--theme-light-1..9`（`l-*`）由主色与白混合、`--theme-dark-1..9`（`d-*`）由主色与黑混合，数字越大越亮/越深：

| 语义            | 取值          | 典型用途                          |
| --------------- | ------------- | --------------------------------- |
| 主文字          | `l-9`         | 标题、选中项文字                  |
| 常规文字        | `l-8`         | 正文                              |
| 次级文字        | `l-6` / `l-7` | 说明、未激活步骤                  |
| 弱文字 / 占位   | `l-5`         | placeholder、禁用文字             |
| 描边            | `l-3` / `l-4` | 卡片边框、勾选框、分隔线          |
| 浮层底色        | `d-5`         | 对话框、下拉面板                  |
| 块级卡片        | `d-4`         | 分组块、输入框、默认按钮          |
| 悬浮 / 选中底色 | `d-3` / `d-2` | hover、下拉选中项、主色按钮 hover |

不要用 `#fff` / `#000` / `rgba(0,0,0,.1)` 这类字面量，除了滑块、对勾这种必须在任何主色下都纯白的元素。

## 4. 三个容易踩的权重问题

1. **组件在自己身上声明变量，继承覆盖不了**。`.el-button` 里写着 `--el-button-bg-color: var(--el-fill-color-blank)`，在 `body` 上改 `--el-fill-color-blank` 不会影响它（它读的是自己层声明的那份）。必须在同元素上用选择器覆盖。
2. **一条 `.el-button` 覆盖会把 `is-text` / `is-link` / `is-plain` 和各状态色一起打掉**。`button.scss` 因此用了 `:not(.is-text):not(.is-link):not(.is-plain):not(.icon):not(.el-button--primary)…` 的排除链。新增变体时记得同步排除，否则文字按钮会变成实心方块。
3. **多选下拉的对勾由更具体的选择器设置**。Element 用
   `.el-select-dropdown.is-multiple .el-select-dropdown__item.is-selected:after` 给对勾上色，
   写在 `&.is-selected::after` 里权重不够，会被静默忽略。必须按同样的选择器结构在 `body` 下再写一条。

## 5. 步骤条的当前步骤

simple 模式的三个状态各自要能一眼分辨，且都不能出现「纯白实心圆」——深色面板上那是最亮的一块，会把视线从内容上抢走：

| 状态         | 形态                               | 说明                     |
| ------------ | ---------------------------------- | ------------------------ |
| `is-wait`    | `l-4` 描边，透明底                 | 未开始，最弱             |
| `is-process` | **主色** 1.5px 描边 + 同色同心内点 | 唯一的彩色焦点，随主题走 |
| `is-finish`  | `l-4` 实心，`d-5` 图标             | 已完成，退到后面         |

两个必须知道的细节：

- **simple 模式不渲染序号文本**。`el-step__icon-inner` 根本不存在，圆点里是没有内容的，所以只给描边会看起来像个空圈。当前步骤的「进行中」实感要靠 `::after` 画同心内点补出来。
- **圆点的尺寸与描边写在 `.el-step__icon.is-text` 上**，process / finish 的覆盖必须带上 `.el-step__head` 前缀（`.el-step__head.is-process .el-step__icon.is-text`），否则被 Element 的 `.el-step.is-simple .el-step__icon { background: 0 0 }` 覆盖回去。

## 6. 滚动条

**统一使用 `el-scrollbar`，不用原生滚动条。** 原生滚动条不受主题控制，Windows 上是一条带箭头的灰色轨道；`scrollbar-width: thin` 只能改粗细，改不了配色。

- 配色、粗细、圆角集中在 `scrollbar.scss`，页面里只写 `<el-scrollbar>`；
- 纵向滑块宽度由 `.el-scrollbar__bar.is-vertical` 决定（`__thumb` 是 `width: 100%`），给 `__thumb` 设宽度不会生效；
- 需要「滚动区高度上限」时用 `max-height` prop，不要自己写 `overflow: auto`；
- 对隐藏滚动条的场景（如横向滑动区域），用原有的 `HorizontalScroll`，不要新写一处 `::-webkit-scrollbar` 隐藏。

## 7. 滑块（`el-slider--panel`）

设置页的「默认音量」用 `el-slider--panel`，样式在 `assets/elements/slider.scss`。

| 部位     | 取值                              | 说明                         |
| -------- | --------------------------------- | ---------------------------- |
| 已滑过段 | `l-2` → `l-4` 主题渐变            | 唯一的高亮，色相跟主色走     |
| 滑轨     | 14% 白                            | 浅灰细线，只做「还没到」的底 |
| 按钮     | 白实心 + 主色 2px 描边 + 轻微投影 | 落在高亮段或滑轨上都还有轮廓 |

两条踩过的坑：

- **高亮段不能用 `l-8`**：它和 14% 白滑轨亮度接近，20% 时左右几乎分不出来；滑到 100% 整条被这层浅色铺满，反而像「一条没被选中的空轨」。要用比面板底色明显更亮、色相明确的主色系渐变。
- **渐变起点不要直接拿 `primary`**：日落橙这类基色偏暗的主题，整条填满时几乎和面板同色，所以要抬一档到 `l-2`。五套配色（星夜紫 / 深海蓝 / 薄荷青 / 樱花粉 / 日落橙）都要在 20% 与 100% 下各看一眼。
- 播放器的音量滑条**不走这里**：它在 `VideoVolume.vue` 的 scoped 样式里，压视频遮罩、与时间轴的白条同一套视觉，不要拿面板滑块的配色去套。

## 8. 已覆盖的组件

`button`、`input`、`input-number`、`slider`、`select`、`dropdown`、`checkbox`、`switch`、`segmented`、`dialog`、`popover`、`tooltip`、`scrollbar`、`loading`。

新增适配时：在 `elements/` 下建 `<组件名>.scss` → 只写变量映射与默认尺寸 → 在 `elements.scss` 里 `@use` → 补一条变更记录。

### 输入框：全局一套「深色框」

`elements/input.scss` 把 `.el-input` 的底色从 `l-2`（基色混 10% 白）改成**主题无关的近黑半透明**：
`rgba(0, 0, 0, 0.24)` 底 + `rgba(255, 255, 255, 0.12)` 内描边 + 6px 圆角，实值纯白、占位 34% 白。
理由：`l-2` 在五套主题里都是一块亮紫/亮橙砖，既不像输入框、又和下拉框撞脸，实值还压在浅底上发灰。

- **圆角走 `--el-input-border-radius` 变量**，不要直接给 `.el-input__wrapper` 写 `border-radius`：
  顶栏搜索框把这个变量设成 `var(--el-component-size)` 做胶囊形，写死 6px 会把胶囊抹平。
- `el-select` 用同一套配色（`--el-fill-color-blank` / `--el-border-color` 换成同样的值、圆角 6px）：
  输入框与下拉框是同一类控件，只是右边多一个箭头，长得不一样会被当成两种东西。
- **禁用态是另一组变量，必须单独覆盖**：`.el-select__wrapper.is-disabled` 的底取 `--el-fill-color-light`、
  描边取 `--el-select-disabled-border`、值文字取 `--el-select-disabled-color`，都不经过上面那几个。
  漏了就回到亮色默认值（实测 `rgb(245, 247, 250)` 底 + `rgb(228, 231, 237)` 描边），表现为
  「`:disabled="loading"` 的下拉在页面刚切换过来时**闪一下白底**再变深」——下载设置页的「类型」踩过。
  `input.scss` 里 textarea 的禁用态同一个道理（`--el-disabled-*`）。
- **不要给局部再覆盖 `--el-input-bg-color`**（顶栏搜索框曾经这么干，结果同一页里比别的输入框亮一大截）。
  需要的是形状差异（胶囊），不是第二套配色。

### 顶栏搜索框（唯一一处「单独设计」的外壳）

`components/common/Search.vue` 不复用输入框那套平底描边——它属于顶栏，是一种「入口」而不是表单里的一格：

| 项   | 常态                                                                        | 悬停  | 聚焦                             |
| ---- | --------------------------------------------------------------------------- | ----- | -------------------------------- |
| 底色 | `rgba(#000,.16)`                                                            | `.24` | `.3`                             |
| 描边 | 1px `rgba(#fff,.16)`                                                        | `.28` | `.55` + 外圈 3px `rgba(#fff,.1)` |
| 高度 | 桌面 38px（`--el-component-size: 40px`，Element 会扣掉描边空间）、手机 34px |       |                                  |
| 圆角 | `var(--el-component-size)`（= 高度，正圆头胶囊）                            |       |                                  |
| 其它 | 左侧放大镜（聚焦时转纯白）、清空按钮 `.6` 白                                |       |                                  |

**改色可以，别加「设计感」**：深色玻璃（`.34` + 顶部高光 + 大投影）在亮色顶栏上是一个黑洞，浅色玻璃（`#fff .09`）在橙色主题下糊成一片雾，两种都被否过；压暗一档在五套主题下都干净。聚焦光晕只能用白，不能用主色——顶栏底色本身就是主色系，主色圈压上去看不见。

### 变体类

变体类只做**尺寸/结构**差异，配色一律沿用全局那一套：

| 变体类                      | 作用                                                              |
| --------------------------- | ----------------------------------------------------------------- |
| `.el-input--panel`          | 只有高度 36px（设置页点击区域更舒服），配色与全局一致             |
| `.el-input-number--panel`   | 116px 定宽，加减按钮透明底 + 细分隔线，需配合组件 `align="left"`  |
| `.el-slider--panel`         | 滑轨 12% 白、已滑过部分取 `l-8`、按钮白色实心 + `l-9` 描边        |
| `.el-button--panel`（text） | 亮色文字 + 半透明白底 hover，避免默认主色文字看不见、hover 变白板 |

数字框的对齐必须走 `align="left"` 属性：Element 的 `.el-input-number.is-center .el-input__inner` 特异性高于普通类选择器，只在变体里写 `text-align` 会被压掉。

## 8. 已知限制

- 只适配了深色主题。`root.scss` 里没有亮色分支，新增亮色主题时这一层要整体过一遍。
- `el-select` 的 `is-focused` 仍用主色描边（`primary`），没有改成 `l-*` 梯度——主色在深色底上是可辨识的，且能表达「当前焦点」。
- `el-tag` 只在 `.el-select` 内部做了深色适配，其它位置的彩色标签仍走 Element 的状态色。
- `el-date-picker-panel` 不在这一层：它嵌在 `detail-metadata-popover` 里，需要透明底与成套文字色，覆盖写在 `components/detail/DetailDate.vue` 的 scoped 块中。选中态的底色与文字必须成对指定（主题最亮底 + 最深字），不能只依赖 `--el-datepicker-active-color`——该变量是输入文字色，跟着走会得到白底白字。

## 9. 验证方式

改动这一层后至少跑一遍：

```bash
pnpm --filter web build-only      # Sass 编译 + 产物
pnpm --filter web type-check
pnpm exec vitest run
```

视觉核对用 CDP 取计算样式，不要只看截图：选中态、hover 态、对勾这类细节在缩略截图里看不出来。可参考 `.cache/ui-theme-check.mjs` 的写法（`getComputedStyle(el, '::after')` 取伪元素）。
