# 窄屏筛选工具栏：展开按钮不再被挤出栏外，开关行可横向滚动

## 问题

移动端首页底部工具条（紧凑版面）一行里排三组分段控件 + 右侧圆形展开按钮。
三组固有宽度 254px、按钮 30px、组间与行内间距约 20px，**合计约 304px**；
而 375 屏下栏内可用宽度只有 315px、320 屏只有 238px。窄屏时整行溢出，
展开按钮被切在栏外（截图里只露出半个圆），既点不到也不好看。

实测（Edge headless，`isMobile`，`/`）：

| 视口 | 栏宽 | 开关区可用 | 内容宽 | 结果         |
| ---- | ---- | ---------- | ------ | ------------ |
| 375  | 335  | 315        | 272    | 勉强，无余量 |
| 360  | 320  | 300        | 272    | 勉强         |
| 320  | 288  | 238        | 272    | **溢出 34px** |

## 做了什么

### 1. 先把宽度让出来（「拉长一点」）

- `views/index.vue`：窄屏 `--filter-bar-inset` 由 `8px` 收到 `4px`（栏左右各多 4px）。
- `IndexFilterBar.vue`：紧凑版面 `--filter-pad-x` 由 `10px` 收到 `8px`（再多 4px）。
- `.bar-compact` 的 gap 由 `5px` 收到 `4px`。

合计多出约 12px。375 / 360 屏由此不再需要滚动，320 屏仍差 34px，交给下面的滚动。

### 2. 开关行独立横向滚动，展开按钮钉在行尾

DOM 由「三组 + spacer + 按钮」改为：

```text
.bar-compact
├── .seg-area            ← position: relative，flex: 1 1 auto
│   ├── .seg-scroll      ← overflow-x: auto，藏原生滚动条
│   │   └── .seg-track   ← width: max-content，各组不被 flex 压扁
│   └── .scroll-hint.is-left / .is-right
└── .collapse-toggle     ← 固定在行尾，不参与滚动
```

- 原生滚动条用 `scrollbar-width: none` + `::-webkit-scrollbar { display: none }` 藏掉：
  Windows 上它是一条带箭头的灰轨道，与深紫栏完全不搭，还会吃掉几像素高度。
- `overscroll-behavior-x: contain`：滚到头时不把页面外层一起带走。
- 删掉 `.compact-spacer`：`.seg-area` 的 `flex: 1 1 auto` 已经负责把按钮推到行尾，
  留着 spacer 会与它争抢剩余空间。

### 3. 两端滚动提示

`.scroll-hint` 是 26px 宽的**边缘渐隐带 + 小箭头**，绝对定位盖在滚动区两端，
不占布局宽度（否则提示一出现又把内容挤窄）：

- 底为 `linear-gradient(90deg, sidebar-bg, transparent)`（右侧反向），
  与 `IndexFilterOptions` 的右沿渐隐同一手法，只把边缘内容淡出，不做硬遮挡；
- 箭头 `el-icon` 取 `l-9`，加一点 `drop-shadow`，从选中项的紫色实底上浮出来；
- 只在对应方向还有内容时出现（`v-show`），点一下滚可视宽度的六成。
- 状态判定用 **1px 容差**：窄屏每组宽度是小数（33.6px 之类），`scrollLeft` 会停在 0.5，
  严格判等会让「已经滚到头」仍亮着箭头。
- 用 `ResizeObserver` 观察滚动区自身尺寸（断点切换、屏幕旋转都会变），
  紧凑版面重新渲染时重新挂观察器。

配色全部走主题 token，不写死色值，五套主题一致。

## 验证

- **320 屏**：`maxScroll = 34`，初始右侧提示可见；点右侧箭头后 `scrollLeft = 34`，
  右侧提示消失、左侧提示出现；展开按钮右边缘距栏右 8px（完整可见）。
- **360 / 375 / 393 / 430**：`maxScroll = 0`，两端提示都不出现，按钮距栏右 8px。
- **桌面 1440**：仍是两段式 `.bar-top`（高 37px、`--filter-sheet-h` = 87px 未变），
  无横向溢出，紧凑结构完全不渲染。
- 五档全部 `pageerror = 0`。截图逐档核对：375 屏三组完整、无多余渐隐；
  320 屏初始为右沿渐隐 + 箭头，滚到最右为左沿渐隐 + 箭头，文字均可读。

未验证：真机（iOS Safari / Android WebView）的中文字体比 headless Edge 略宽，
375 屏的 21px 余量在真机上可能更紧；真机的触屏滚动手感也无法在无头浏览器里确认。
逻辑上真机若溢出，会走同一条滚动 + 提示路径。

## 文档

- `docs/modules/web/index-filter.md`：紧凑条一节补充开关行滚动与提示的实现口径，
  写明「不要用实底小圆点压字」「不要用 padding 给箭头让位」两条踩过的坑。
- `web/AGENTS.md`：同一条约束写进窄屏筛选栏条目。
