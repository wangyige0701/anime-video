# 季详情页 `/season/:seasonId/:name`

季详情页把「按季」视图里的季卡片落成一个完整页面：一季一页，头图、资料、集列表、
播放都在这一页完成。页面是 `web/src/views/season/[seasonId]/[name].vue`，路由名 `Season`
（`WebRoute.SEASON`），id 为 32 位十六进制——`extendRoute` 对 `:seriesId` 与 `:seasonId`
加同一条约束，`/season/abc` 提前 404，不会落到系列详情页。

末段 `:name` 是**季标题**，与系列详情页 `/:seriesId/:name` 同构：地址栏能认出是哪一季，
`route.meta.setTitle(name)` 同时写浏览器标签页标题。数据到位后页面会比对 URL 末段与真实季标题，
不一致就 `router.replace()` 纠正（改完季标题地址栏也会跟着变）。
旧版 `/season/:seasonId` 由 `router/index.ts` 里一条 redirect 接住，先落占位「季」，再被上一步纠正。

## 页面内容

| 区域     | 实现                                                                                                                                                            |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 回主系列 | 宽屏是标题行左侧 `← 主系列` 胶囊；窄屏放在海报右侧信息列顶部（`主系列` 标签 + 系列名链接 + 右箭头）。合并成员的季也回主系列，避免落到「按系列视图看不到」的页面 |
| 头图     | 季图集 → 系列图集 → 同系列其它季首图（与 `entries.ts` 的封面回落同序，只是整组轮播）；多图时右上角有排序入口                                                    |
| 标题     | 季标题，可编辑（空标题 = 恢复季目录名，用服务端返回值纠正本地值）                                                                                               |
| 资料区   | `DetailMetadata` + `DetailDescription`，写入走季资料聚合端点                                                                                                    |
| 集列表   | 复用 `DetailSeason`（`sortable=false` 去掉季拖拽手柄），整页一个季、进入即展开；**折叠标题保留**（季名 + 集数），它同时是集列表的标题行与吸顶行                 |
| 空集占位 | 见下节：一键补齐 Bangumi 的缺集，占位行可上传/下载绑定；**手机端不渲染入口**                                                                                    |
| 同步     | `SeasonBangumiSync.vue`（`useEditable()` + `syncAvailable` 才显示，**只面向电脑端**），走季级三段接口；写入后自己重取一次季 DTO，`syncFromDto()` 连集列表一起写回（含集标题、类型与集号） |
| 播放     | `VideoBox.openAndPlay()`；`PLAYER_PLAYLIST` **只含本季**，跨季连播属于系列详情页的语义                                                                          |
| 记录键   | 播放记录、历史与返回链接按**主系列**（`mainSeriesIdOf()` 反查，与首页共用）；`season.seriesId` 只用于季资料、刷新与图片上传                                        |
| 刷新     | 左上角「刷新当前系列」按 `videoStore.refreshTargetId`（进页面时设为 `season.seriesId`）扫描**归属系列**，不是播放作用域的主系列；刷新完成后监听 `refreshEmitter` 的 `refreshed` 重取本季        |
| 找不到季 | `router.replace` 回首页，不落到系列详情页（那里没有这个季）                                                                                                     |

## 空集占位（详情页这一侧）

季里可能有一批「Bangumi 有、本地还没文件」的集。它们以**占位行**的形式与真实集混排
（同一张网格、同一套序号），数据与接口见
[docs/modules/server/episode-slots.md](../server/episode-slots.md)。

- 合并与排序在 `web/src/utils/seasonTimeline.ts` 的 `buildSeasonRows()`：**顺序只看 `sort`**，
  真实集按 `sort` 升序，占位（没有 `sort`）拿自己的集号当位置插进去；同位置时文件在前。
  集号不参与排序，只用于显示。
- 行首标签分两种：有集号显示「第 1 集」，合并集（一个文件装了连续几集）显示「第 1-3 集」；
  **没有集号时只显示季内序号**（`01`），不拼「第 N 集」——那个 N 只是索引，不是官方集号，
  写成「第 N 集」等于把索引冒充成事实。手动改集号是单值操作，会把区间一并清掉。
  点开编辑时**没有集号的行留空**（`placeholder`「不设集号」），不预填季内序号：预填后回车
  会把序号写成集号，等于绕过「集号只能来自官方或用户手动设置」这条规矩；失焦自动保存、
  Enter 保存、Esc 取消，数值未变化不发请求。
- 占位行不可播放、不可拖拽；有占位时整季隐藏集拖拽手柄（行里混着两类节点，拖拽下标与集数组对不上）。
- 右侧「+」菜单：上传本地文件 / 从蜜柑获取 / 删除这条占位。删除会记进 `dismissedSlots`，
  再补齐也不会补回来，所以确认框要写明这一点。
- 季节标题行的「新增 → 按 Bangumi 补齐集数」只在**已绑定条目**时出现；集数只认条目里真实存在的
  正片，不按 `eps` 估算。
- **手机端不渲染这两个入口**：`desktopEditable = useEditable() && !useCompactLayout()`。
  除了「绑定只做电脑端」这条产品约束，还有排版原因——按钮都挤在季标题行内，手机上会把标题顶成两行。
  服务端 `localOnly` 是最终裁判，前端只是不给入口。
- 入库（上传或下载器落位）后走 `refreshSeries()` 重取：新集是扫描出来的，读缓存不会自己长出来。

## 资料字段的回落

季字段可能整块没填（老数据、只同步了某一季）。列表条目早就在 `entries.ts` 里回落到
系列主节点，详情页必须用同一套规则，否则会出现「列表有日期、详情空白」。

回落由 `utils/seasonProfile.ts` 的 `createSeasonProfile()` 实现，**只影响展示与控件初值**：

| 字段          | 回落条件                             |
| ------------- | ------------------------------------ |
| `description` | 空串                                 |
| `date`        | 年月任一缺失（半截日期不算有效日期） |
| `types`       | 空数组                               |
| `status`      | `0`（未设置哨兵）                    |

编辑仍然只写季字段：写空就是清空季字段，之后继续回落，**不会把系列的值复制进季**。
首帧季数据还没到时用 `emptyProfile()` 占位（读空值、写空实现），否则控件读 `season.types.length`
会因为季是空对象直接抛错。

## 共用「资料字段」表面

元数据控件（类型 / 状态 / 上线时间 / 简介）只认 `data/profile.ts` 的两个接口：

- `EditableProfile`：`description / date / types / status` + 四个 `xxxRef` + 六个 `update*` / `remove*`；
- `DescriptionTarget`：简介编辑只需要读值与提交。

系列详情页直接传 `Series`，季详情页传 `createSeasonProfile()` 的包装对象；控件本身只写一份。
季侧新增的 `updateDescription / updateDate / removeDate / updateTypes / updateStatus / removeStatus`
全部落到 `PUT /data/season/:seasonId/profile`（**不新增单字段端点**：季资料本就是聚合补丁语义）。

## 与系列详情页的关系

两页共用：`DetailImage`、`DetailMetadata`、`DetailDescription`、`DetailSeason`（集列表与集排序）、
`VideoBox`、`PLAYER_PLAYLIST`、`DETAIL_SERIES_DATA`，以及 `utils/videoPlay.ts` 的 `createVideoPlayData()`
（点集后的播放数据映射只写一份）与 `scss/mixin/detail-shell.scss`（根容器留白、海报与信息列横排）。
差异只有页面自己的骨架：

| 项目     | 系列详情页                           | 季详情页                       |
| -------- | ------------------------------------ | ------------------------------ |
| 季面板   | `el-collapse` accordion，可折叠/排序 | 单个展开项，可折叠但禁止季拖拽 |
| 播放列表 | 全部季拼接（含合并成员）             | 只含本季                       |
| 返回     | 浏览器返回                           | 面包屑回系列                   |
| 浏览记录 | 只在 `VideoBox.setVideo()` 时写入    | 同左（打开页面不记）           |

**不抽「整页外壳组件」**：模板真正重复的只有 `.top`（海报 + 信息列）与两处 `DetailDescription`，
约 20 行；其余是 `actions`（主季/收藏/同步）与返回胶囊、accordion 与单季、合并季与单季的差异。
抽成外壳需要标题、标题操作、返回、移动端标题附加项、列表等 5 个以上插槽，两页模板从合计 203 行
变为外壳约 90 行 + 两页各约 60 行，总量不降；而且 `.top` / `.title-row` / `.title` 这些 scoped
选择器会跨组件失效，必须把样式搬进外壳或改用 `:deep`，回归面覆盖两个核心页面。
现有的共享策略是「下沉到子组件 + 开关」（`DetailSeason` 的 `sortable`、`EditableProfile` 的两个实现），
页面骨架保持两份，只把同尺寸的布局声明放进 mixin。

## 验证

- `test/web/entry-target.test.ts`：季条目进季详情、系列条目进系列详情、缺季 id 时退化。
- `test/web/season-profile.test.ts`：四类回落、半截日期、无回落来源、写操作只落季、loading 透传。
- 浏览器实测（Edge + playwright-core，1440×900 与 375×812）：头图回落系列图集、资料区回落系列值、
  集列表标题栏（季名 + 集数）与集卡片正常、窄屏隐藏所属系列标签（面包屑已表达）、
  系列详情页两个季面板无回归。
