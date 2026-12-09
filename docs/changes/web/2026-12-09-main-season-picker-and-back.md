# 季页路由带标题、主季下拉、回主系列与窄屏布局

## 一、季详情页路由：与系列详情页同构

`/season/:seasonId` → `/season/:seasonId/:name`，末段是**季标题**（浏览器地址栏可直接辨认，
`route.meta.setTitle(name)` 同时写浏览器标签页标题）。

- 文件：`views/season/[seasonId].vue` → `views/season/[seasonId]/[name].vue`（`git mv`）；
- 跳转：`utils/entries.ts` 的 `entryTarget()` 带上 `name: entry.season?.title ?? entry.title`；
- 旧链接：`router.addRoute({ path: '/season/:seasonId', redirect: … })` 接住书签与历史记录，
  先落到占位「季」，页面拿到真实标题后 `router.replace()` 纠正一次
  （因此用户改季标题后，地址栏也会跟着更新）；
- 地址末段与真实标题不一致时（旧链接、改名后）由页面 watch 纠正，避免出现两个不同 URL 指向同一季。

## 二、主季切换：从「一排 chip」到「一个下拉」

原实现是横排 chip，且模板在 `.title-row` **外面**，独占一行（32px + 15px 间距）；chip 文字用
`season.title`，季标题同步后就是系列标题，等于把页头大标题再抄一遍。

现改为：

- `el-select`（`--el-component-size: 30px`、宽 106px）+ 前置「主季」标签；
- 移进 `.title-row`，跟在收藏与「同步 Bangumi」之后，与标题同排；
- 选项名「第 N 季」（`sort` 是季之间唯一稳定的区分）；
- 门禁不变：候选 = `subjectIds` 非空的**本系列**季，不足 2 个不渲染；`useEditable()` 为假不渲染。

## 三、季页「回主系列」：按端分置

被否过两次的形态记在这里，避免再走回头路：面包屑会与标题重复；放进顶栏的箭头会被读成「系统返回」。

| 设备 | 位置 | 形态 |
| --- | --- | --- |
| 宽屏（> 768px） | 季标题行最左侧 | `← 主系列` 胶囊，32px 高，与标题同排 |
| 窄屏（≤ 768px） | 右侧信息列顶部（海报右边） | `主系列` 浅底标签 + 系列名（白色 + 常驻下划线）+ 右向箭头 |

窄屏那行是**链接**不是标签：下划线 + 右箭头是「能点」的信号；用正文白而不是主题主色，
因为页面背景就是主色系，紫字压上去几乎看不见。

## 四、窄屏布局

```
标题（独占整行，在海报上方）
海报（116px） | 主系列入口 + 元数据卡片
剧情简介（整宽）
```

- 标题从 `.info` 里提到 `.top` 之前（`v-if="isMobile"`，宽屏仍在信息列里），
  否则信息列只剩 254px，长标题被压成每行四五个字的竖条；
- `.top` 保持左右布局（用户明确要求「图片和状态面板和原来一样左右布局」），
  只有信息列内部竖排；
- 窄屏收掉会把标题挤变形、且与顶栏互相压住的按钮：
  `GlobalActions`（刷新）、`BangumiSync`、`SeasonBangumiSync` 均 `display: none`。
  `useEditable()` 在真机本来就不给这些入口，样式隐藏是调试窄窗口时的布局兜底。

## 五、验证

Edge（playwright-core，无头）实测：

| 场景 | 结果 |
| --- | --- |
| 旧链接 `/season/:id` | 重定向到 `/season/:id/<季标题>`，`document.title` 为季标题，无 router 警告 |
| 首页「按季」卡片 | `href` 带季标题，点击后 URL 与标题正确 |
| 季页 1920 | 标题行 `← 主系列` 83×32（`backTop=93` / 行高 38 居中），标题 1027px 单行 |
| 季页 390 | 标题整行 342px（海报上方，2 行）；海报与信息列左右并排；`host-link` 带下划线与箭头；胶囊/同步/刷新均 `display: none` |
| 系列页 390 | `BangumiSync` 与 `GlobalActions` 均 `display: none`，标题 214px |

三个页面 console 均 0 warning / 0 error。全量 `vitest` 140 文件 / 1331 例、`type-check`、
`web build`、`check-undefined`、`check-vue-tags` 通过。

**未验证**：真实数据下「同系列 ≥2 个已绑定条目的季」时下拉的展开与切换（库里没有这种系列）；
下拉的宽度与位置是在临时放开候选门禁后实测的。
