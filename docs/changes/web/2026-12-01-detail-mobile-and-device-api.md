# 详情页移动端重排，设备判定收敛为一套入口

## 背景

详情页只做过「把留白改小、海报缩窄」这一步，结构仍是桌面的：

- 剧情简介挂在信息列里，被海报挤在右侧，窄屏下只有 219px 宽，一段长文要读七八行才换一次；
- 元数据是「三列 + 竖线」的桌面表盘，375 屏里每列剩 82px、再去掉 40px 内边距，类型标签只能竖着一个一个排，整块长到六行；
- 简介不折叠，长文本会把剧集列表顶到两屏之外；
- 集卡片是桌面高度，触屏点按时容易点到隔壁；拖拽手柄在手机上按不住（先触发页面滚动）。

同时设备判断散在两处：断点值靠 `token.$mobile-width`，触屏判断在 `utils/pointer.ts`，
各组件里散落着 `@media (max-width: …)`、`(hover: none)`、甚至 `720px` 这种「差不多」的断点。

## 改动

### 详情页结构

**剧情简介从信息列拆出来，成为 `.top` 之后的独立区块。**

模板上不再把 `<DetailDescription>` 塞进 `.info`，也不需要媒体查询把它「拉宽」：

```vue
<div class="top">海报 + 标题 + 元数据</div>
<DetailDescription class="description-block" … />
<el-collapse>剧集</el-collapse>
```

这样语义就是三段：概览、简介、剧集。桌面给 `.description-block` 加 `max-width: 980px`
（整行 1210px 一行字数过多不好读），窄屏取消上限、占满整行（327px）。

其余细节：

- **元数据两行**：状态与上线时间并排一行，类型独占一行；竖线在窄屏去掉
  （`.item:not(:last-child)::after`，选择器必须带 `:not()`，否则压不过原规则）。
- **类型标签**收一档：13px → 12px、内边距 4/8 → 3/6、间距 10 → 6，六个标签两行内放完。
- **简介折叠**：只露 6 行 + 「展开全部」，折叠高度按实际行高算（`--collapse-height`），
  不写死 px；底部 22% 渐隐提示还有内容。桌面不读 `collapsed`，排版不受影响。
- **上线时间不换行**：窄屏把「重置」按钮的 20px 左间距收掉，`2026 / 10` 保持一行。
- **状态删除按钮**从胶囊右上角挪到行尾：触屏是常显的，浮在角上像颗脏点。
- **集卡片**抬到 52px 起、字号 15px，行间 6px；**触屏隐藏集/季的拖拽手柄**
  （按住会先滚动页面，松手又容易误触播放）。
- **海报** 104 → 96px，给信息列多让 8px。

### 首页列表

- 封面 151 → **139.5px**（`--list-gutter: 32px`），比例仍是 2:3。
- 「屏幕边到卡片」与「两列之间」由同一个 `--list-gutter` 驱动：
  `.index` 的窄屏 `padding-inline: calc(var(--list-gutter) - $mobile-padding)`，
  `IndexList` 的 `column-gap: var(--list-gutter)`。改一个值整体收放，不会错位。

### 设备判定：一套入口，两个语言各一份

**SCSS**：新增 `src/scss/mixin/device.scss`，只有四个 mixin，全部读同一个断点值：

```scss
@include device.mobile { … }        // max-width: $mobile-width
@include device.desktop { … }       // min-width: $mobile-width + 1px
@include device.coarse-pointer { … } // (hover: none)
@include device.short-viewport { … } // (max-height: 480px)
```

全项目 22 个文件的 `@media` 字面量已替换为 `@include device.*`，包括把 `SettingField`
的 `720px` 统一回断点值。

**JS**：`utils/device.ts` 成为唯一入口，原来的 `utils/pointer.ts` 合并进来并删除：

| 导出 | 回答的问题 |
| ---- | ---- |
| `isMobileWidth()` / `MOBILE_BREAKPOINT` | 现在要不要换窄屏版面 |
| `useCoarsePointer()` | 这台设备有没有鼠标悬停 |
| `isHandheldDevice()` / `usePcOnly()` | 这是不是手机、能不能用电脑端功能 |

三者不可互相替代：横屏手机宽 812 不是窄屏但仍无悬停；电脑窗口缩到 375 是窄屏但仍是电脑。

### 关于「拆成两个样式文件一起导入」

Sass 的 `@use` 会把被引入文件的规则插在**引入位置**，而移动端覆盖必须晚于桌面规则：
放 `<style>` 顶部会被后面的桌面规则按同特异性覆盖，放末尾又违反「`@use` 必须在所有规则之前」。
所以差异样式没有拆成 `detail.mobile.scss` 用 `@use` 引入，而是集中到组件内的
`@include device.mobile { … }` 块；可以复用的部分（断点、mix、变量）放在 `scss/mixin/` 下，
由组件 `@use` 引入——这也是项目里 `metadata.scss` 一直以来的用法。

## 修复

`DetailStatus.vue` 的 scoped 样式此前没有 `@use token`，新增媒体查询后引用了
`token.$mobile-width`，Sass 编译直接 500（页面里表现为样式请求返回 500、整块状态区无样式）。
已补上导入。

## 验证

- 详情页（375×812，长简介系列）：描述区 `x=24, w=327`（整行），折叠 6 行 + 「展开全部」，
  元数据两块高度 66 + 71（原 168），日期 `2026 / 10` 单行，集卡片 90px 高、拖拽手柄 `display: none`。
- 首页：卡片 139.5×237，左 32 / 右 32 / 列间 32，筛选栏 311 宽与列表左对齐。
- 桌面 1440：详情页描述 `max-width: 980px`，列表 6 列、筛选栏单行，悬停展开正常。
- `vue-tsc`、`web build` 通过；全量 `vitest` 78 文件 / 716 用例通过。

## 已知取舍

- 触屏去掉了拖拽手柄，集/季排序在手机上暂时没有替代入口（后续可做「长按进入排序模式」）。
- 简介折叠固定 6 行，不分桌面/手机两套行数；桌面本来就不折叠。
- `--list-gutter` 提到 32 后，筛选栏也跟着内缩（它与列表共用同一条左右基线）。
