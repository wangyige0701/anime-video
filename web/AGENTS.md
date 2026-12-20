# Web 前端开发约定

## 项目概览

`web/` 是基于 Vue 3、TypeScript 和 Vite 的前端应用，主要依赖 Pinia、Vue Router、Element Plus、VueUse 与 hls.js。应用入口为 `src/main.ts`，页面由 `src/views/` 下的文件路由生成，播放器实现集中在 `src/video/`。

主要目录职责：

- `src/api/`：按业务领域封装服务端请求，公共响应处理位于 `src/api.ts`（含 CSRF 请求头注入）。
- `src/components/`：通用组件及详情、侧边栏等业务组件。
- `src/data/`：业务数据访问和组合逻辑。
- `src/events/`：跨模块事件定义。
- `src/keyboard/`：播放器快捷键声明、注册和触发逻辑。
- `src/player/`：播放器状态切片（`state/`）、命令层（`commands.ts`）、播放列表纯函数、平台适配（`platform/`）与媒体传输层（`transport/`）。
- `src/stores/`：Pinia 状态；播放器状态以 `stores/player.ts` 为中心。
- `src/utils/`：可复用且不属于组件的工具与组合式逻辑。
- `src/video/components/`：播放器、控制器、时间轴、字幕等 UI 组件。
- `src/video/hooks/`：预览图、音量手势、快捷键等播放器专用组合式逻辑。
- `src/views/`：由 `vue-router/vite` 生成路由的页面组件。
- `src/scss/` 与 `src/assets/`：主题变量、设计 token、全局样式及组件样式基础。

路径别名沿用现有配置：`@/` 指向 `src/`，`~shared/`、`~types/` 分别指向仓库根目录的共享模块。路由配置通过 `~shared/server-route-config`、`~shared/web-route-config` 导入，系列状态和类型枚举通过 `~shared/series-status`、`~shared/series-types` 导入；`shared/config-parser.ts` 依赖 Node，不能导入浏览器运行时代码。Vue、Vue Router、Pinia、Element Plus 的常用 API 已由 Vite 自动导入，新代码应先遵循当前导入方式，不要重复建立另一套入口。

## 系列、季、集数据方案

首页按季卡片的所属系列标记放在海报下缘，右侧避开收藏按钮；溢出的长标记悬停时连续循环滚动，尊重系统减少动态效果设置。详情页图片超过 7 张时，轮播分页器只显示当前附近的 5 个圆点与“当前/总数”，避免窄屏溢出。

剧集的 `sort` 是连续的显示位置，`episodeNumber?` 是可含小数的独立集号，`episodeNumberEnd?` 是合并集覆盖到的最后一集。行首标签：有集号显示「第 1 集」、合并集显示「第 1-3 集」（`formatEpisodeRange()`），**没有集号时只显示季内序号**（`01`），不拼「第 N 集」——索引不能冒充官方集号。详情页点击集号可手动编辑，手动编辑是单值操作，会把区间一并清掉；**没有集号的行点开时输入框留空**（`placeholder`「不设集号」），不能预填 `sort`——预填后回车会把季内序号写成集号，等于绕过「集号只能来自官方或用户手动设置」这条规矩。`PUT /episode/:id/number` 返回整季集 DTO 并同步本地顺序。同步 Bangumi 时把官方 `sort` 写为 `episodeNumber`，合并文件的结束集号写 `episodeNumberEnd`，并按官方顺序整体重写 `sort`。**顺序只看 `sort`**：空集占位没有 `sort`，用自己的集号当位置插入；集号只用于显示，不参与排序。扫描清理不存在文件后，服务端会把剩余集按原 `sort` 顺序连续重编为 `1..N`（不写 `episodeNumber`），因此没有集号的行从 `01` 开始显示，不会因历史删除/改名留下的空洞从中间值开始。实现与验证见 [详情页剧集排序](../docs/modules/web/detail-episode-sort.md)。

`src/data/` 将服务端 DTO 转为带响应式状态、实例缓存和更新方法的领域对象。类型契约来自 `~types/videos`，请求函数位于 `src/api/series.ts`、`season.ts`、`episode.ts`，`stores/video.ts` 只作为页面访问数据层的薄封装，不重复保存实体列表。

### 数据模型与职责

| 类        | 核心字段                                                                                                                                | 子级关系              | 可编辑字段                                   |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | -------------------------------------------- |
| `Series`  | `id`、`path`、`name`、`title`、`images`、`description`、`date`、`types`、`status`、`mergedIds`、`mergedSeasonOrder`、`mergedImageOrder` | `seasons: Season[]`   | 标题、图片、描述、日期、类型、状态、合并关系 |
| `Season`  | `id`、`sort`、`path`、`title`                                                                                                           | `episodes: Episode[]` | 标题、排序                                   |
| `Episode` | `id`、`sort`、`path`、`extension`、`title`                                                                                              | 无                    | 标题、排序                                   |

三类对象的可编辑字段统一保存在 `values` 映射中（`{ [K in keyof DTO]: Ref<DTO[K]> }`，每个字段一个 `ref()`），对外通过 getter 暴露，因此组件读取 `series.title`、`season.episodes` 等普通属性时仍会建立响应式依赖。字段名只在 `values` 定义和构造时的 DTO 赋值中各出现一次。`id`、路径、目录名和扩展名当前没有前端更新方法，应视为服务端扫描结果和实体身份，不要在组件中直接改写。

实体构造与关系装配是两个步骤：`new Series(dto)` 不会自动解析 `dto.seasons`，`new Season(dto)` 也不会自动解析 `dto.episodes`。完整树必须显式执行 `series.setSeasons()`，并为每个 season 执行 `season.setEpisodes()`。新增数据入口时必须复用这一装配方式，避免把原始 DTO 数组混入领域对象数组。

### Common 缓存与关系引用

`Series`、`Season`、`Episode` 都继承 `Common`，各自维护以实体 ID 为 key 的静态实例 `cache`。构造函数发现同 ID 实例时会直接返回缓存对象，不会使用新 DTO 覆盖旧字段；因此需要接受服务端新数据时，必须先走现有刷新清理流程，不能依赖重复 `new` 完成更新。

父子数组使用 `Common.createRef()` 创建的只读 `customRef`：

- `track()` 在 `seasons` / `episodes` getter 中显式收集依赖。
- `update(newValue)` 由 `setSeasons()` / `setEpisodes()` 调用，替换整个数组并触发依赖更新。
- `bindCache` 按实体 ID 保存 `{ ref, track, update }`，实例缓存被删除并重建后仍可复用原关系 ref，使持有该响应式关系的视图能够接收后续替换。

`bindCache` 定义在 `Common` 且只以 ID 为 key。调整 ID 方案、增加新的数据实体类型或修改缓存隔离方式时，必须确认不同实体的 ID 不会碰撞，并同时检查 `filterBindCache()` 对关系引用的清理范围。

### 初始化与详情装配

`Series.initialized()` 是全局数据初始化入口，`App.vue` 通过 `useVideoStore().initialize()` 调用：

1. 首次调用设置 loading，并请求不包含季、集详情的 series 列表。
2. 每个 DTO 构造成 `Series` 并进入实例缓存。
3. 并发初始化调用共享 `globalWaitPromise`，避免重复发起同一批请求。
4. 初始化成功后设置 initialized；后续调用直接返回 `Series.cache` 当前值的数组副本。
5. 初始化失败时显示错误、结束 loading 并以当前空结果完成 Promise，但不设置 initialized，使后续调用仍可重试。

`Series.getSeriesDetail(seriesId)` 会先确保全局初始化完成，然后按缓存状态选择装配路径：

- series 不在缓存时，请求完整 series detail，创建 `Series`，把响应内每个 season/episode 转为对应领域对象并建立完整树。
- series 已缓存但 `seasons` 为空时，通过 `getSeasons(seriesId)` 请求季列表；该响应中的 episode 同样转换后再设置到 season。
- series 已经挂载 seasons 时直接返回缓存对象，不重复请求详情。

虽然 `api/season.ts`、`api/episode.ts` 还提供按 ID 或父级查询的独立请求函数，但当前 `Season`、`Episode` 类没有静态加载入口，现有对象树统一由 `Series.getSeriesDetail()` 装配。组件不要绕过 Series 入口直接请求后塞入局部数组，否则会破坏实例 cache 和关系 bind cache 的一致性。

唯一的例外是「本地已经有一棵完整的树，只需要把服务端新值写回」：季详情页同步写入后用 `getSeasonById()` 重取一次 DTO，交给 `Season.syncFromDto()`。原因是 `Season`/`Episode` 都按 id 缓存，`new Season(dto)` 只会返回旧实例，换新实例又会让播放列表、关系 ref 指向另一份状态。`syncFromDto()` 必须**同时**写季字段与集列表（内部用 `Episode.fromDto()` 复用缓存实例、就地覆盖）：Bangumi 季级同步改的正是集标题、类型与集号，只写季字段会让集行停在同步前，看起来就是「同步完页面没刷新」。

详情页通过 `useVideoStore().getSeriesDetail()` 获取 `Series`，将其放入浅响应容器，并通过 `DETAIL_SERIES_DATA` provide 给剧集选择等后代组件；季详情页 `/season/:seasonId/:name`（`views/season/[seasonId]/[name].vue`，末段是季标题）只 provide `DETAIL_PROFILE`。

**详情页两个 provide 必须分开**：`DETAIL_SERIES_DATA` 给真正的 `Series` 领域对象（`BangumiSync` 需要 seriesId、季列表）；`DETAIL_PROFILE` 给资料区（元数据与简介）的 `EditableProfile`。合并成一个 symbol 时「给控件单元数据、给同步组件系列对象」就不可能，`BangumiSync` 会拿到一个没有 `seasons` 的对象。`DETAIL_PROFILE` 的取值规则：有主季 → `createSeasonProfile(主季, profileFallbackOf(系列))`（编辑落 `PUT /season/:id/*`），没有主季 → `series` 自身字段（编辑落四个系列单字段端点，写系列源数据），**首帧 `series.value` 还是空对象时返回 `emptyProfile()`**（否则 `DetailTypes` 读 `types.length` 直接抛错）；两条路径由 `mainSeasonId` 互斥，不要在两处各判一次。季详情页只 provide `DETAIL_PROFILE`。主季切换器是 `components/detail/MainSeasonSwitch.vue`：候选取 `mainSeasonOptions()`——**页面上能看到的季**（本系列 + 合并成员）里有资料可投影的那些，判据是共享层的 `hasSeasonProfile()`（与服务端投影、接口校验同一份），**不要求已绑定 Bangumi**（季资料可以手填；早先只认已绑定的季，而全库没有一季绑定，入口在所有页面都不渲染）。候选不看标题：系列标题与季标题互相独立、不参与投影，只有标题的季切过去页头一字不变，所以 `hasSeasonProfile()` 只算简介/日期/类型/状态四项。**不做下拉框**：选项是季标题，长标题在下拉里只能露几个字，改成「触发器（当前标题省略） + 弹层列表（`el-popover`，popper-class 覆盖亮色，长标题换行）」，标题为空才退回「第 N 季」。候选 < 2 时不给列表，改成一个灰掉的「暂不可切换」占位 + 悬停说明「怎样才能切」，但**只在页面上有第二块季面板时**出现（单季系列多这一行就是噪音）；`useEditable()` 为假（非电脑形态 / 只读设备）时整块不渲染，窄屏再叠一层 `display: none`；它的 props 全部可选带默认值，因为父组件首帧的 `series.value` 是空对象。**传给它的是新数组**（`mainSeasonSeasons` computed）：`seasons` 是 shallowRef、原地 `splice` 后数组引用不变，直接传会让子组件的 computed 永远停在首帧的空数组上。播放时从当前 `Series -> Season -> Episode` 组合 `VideoPlayData` 交给 player store；数据实体本身不保存播放进度或播放器状态。**两个详情页共用 `src/utils/videoPlay.ts` 的 `createVideoPlayData()`**：它只收 `{ series: { id, title }, season: { id, title }, episode }`，系列页传 `Series`、季页传季的 `seriesId` + 主系列标题；不要在任何页面里手拼 `VideoPlayData` 字段（漏一个的表现是播放器标题/路径空掉，类型上发现不了）。

播放器不在路由里，`VideoBox` 是 fixed 浮层（两个详情页都把它放在页面根元素内的 `<Teleport to="body">` 中：移动端路由过渡会位移并临时给根元素加 `transform`，普通 fixed 后代会被困在包含块里；`Teleport` 不影响模板 ref、事件与 `onBeforeRouteLeave` 拦截）；详情页用 `onBeforeRouteLeave` 拦住返回——播放器可见时 `close()` 并取消导航（`vue-router` 会恢复地址），这样手机按返回是「退出播放」而不是「回首页」。`VideoBox.close()` 内含退出全屏，外部关闭一律走它，不要直接调 `hide()`。
移动端（`device.mobile`）的浮层铺满整屏、连固定定位的 header 一起盖住：播放器打开时它就是这一屏的全部内容，留一条搜索框在外面会让画面上下不对称，退出全屏（播放器仍开着）时也像页面缺了一块。标题与控制栏各自用 `env(safe-area-inset-top)` 让开刘海，不要靠整体下移遮罩来避让。**网页侧不要为「顶部栏被状态栏压住」写任何补偿**：那是壳退出全屏时没恢复 `decorFits` 导致的（见 `docs/changes/android/2026-12-03-exit-fullscreen-restore-insets.md`），改遮罩位置只会把问题移到别处。遮罩是纯黑——16:9 上下各留近 300px，半透明会透出详情页内容，反而像播放器没打开。

「最后观看」标注不是进入详情时的一次性快照：`DetailSeason` 的 `lastEpisodeId` 跟随 `playerStore.lastEpisodeId`，播放器每次 `setVideo()`（详情页点击、播放器内选集、自动连播）都会实时移动标注；标注换到别的季时详情页同时展开对应面板。该记录是全局的，`utils/lastWatched.ts` 的 `findSeasonIdOfEpisode()` 负责过滤出落在本页季列表里的集，避免串用其它系列的位置。进入详情时仍从 `getLastEpisodeId()` / `getLastSeasonId()` 恢复一次，作为没有实时记录时的兜底。关闭播放器不会清除该记录，标注必须一直保留到下一次播放或重新进入详情。图标与集类型标签同在集号行右侧，不要用绝对定位放到卡片右上角——特别篇标签常驻显示，两者会重叠。

季面板不做内部滚动，集全部铺在页面主滚动容器里，高度随集数量增长。季标题 `position: sticky` 吸在全局 header 底边（`token.$header-height`，窄屏是更矮的 `$mobile-header-height`，媒体查询里同步覆盖）：间距用标题栏自身的 `padding-top` 表达，不要用 `top` 偏移留缝——缝隙会让滚动内容从标题和 header 之间穿过去。因此 `.season` 不能加 `overflow: hidden`（祖先裁剪溢出会让 sticky 失效），圆角由标题栏顶部和内容区底部分别声明。

标题栏与内容区必须用**同一个不透明底色**：半透明会让滚过的集卡片从标题下面透出来，而两块区域颜色不一致会直接看出分层。底色取 `d-2`，保留与中段背景的明暗关系。**整块季面板的轮廓只画一次，画在根节点 `.el-collapse-item.season` 上，而且必须用 `box-shadow: 0 0 0 1px` 而不是 `border`**：边框进盒模型，而 Element 的折叠动画按 `scrollHeight` 量高度，切换瞬间多出/少掉这 1px 就会看到底边「闪一下」；阴影不占布局、也不参与动画测量，收起态和展开态共用同一条轮廓，不会在标题栏下面再冒出一条线。同理标题栏与内容区都不再单独画边框（Element 给 `__wrap` 的默认 1px 底边必须显式清零——它的高度就是动画高度，那条边会贴着动画边缘一路扫下去）。颜色写在 `--ring` 上，**自定义属性不会求值 Sass 函数，必须插值**（`0 0 0 1px #{map.get(token.$theme, 'l-4')}`）：原样写 `map.get(...)` 会当成字面量输出，`var(--ring)` 整条失效且不报错。层次感用标题栏底部 10px 的向下渐变，只在吸顶时显示——CSS 没有「已粘住」伪类，用 `getBoundingClientRect().top` 与 sticky 阈值比较（滚动回调经 rAF 合并）驱动 `is-stuck` 类。那个渐变不要用 `box-shadow` 做，它会在标题左右两侧发灰。收起态（`.season:not(.is-active)`）要给标题栏四角圆角，避免方角盖住根节点的圆角轮廓。

「全部关闭」是详情页层面的悬浮按钮（`views/[seriesId]/[name].vue`），复用「回到顶部」的圆形样式，`position: fixed` 在右侧留白区、header 下方，只在 `activeSeasonId` 有值时出现（按钮 `Teleport` 到 body，避免过渡期间被根元素的 `transform` 包含块钉在整页内容底部；`onBeforeRouteLeave` 确认离场（非播放器拦截）时加 `is-leaving` 快速淡出，页面滑走后不在视口原地滞留）。不要把它塞进每个季标题里，也不要做「全部展开」——面板是 accordion，一次只会打开一个。窄屏时它移到标签栏上方并靠右 `16px`，与右下角 `FloatingTools`（移动端也 `right: 16px`）同一竖列；首页被 keep-alive 挂起时 `IndexFilterBar` 必须撤回 `--filter-sheet-h`（挂起态 DOM 移出文档会量出 `0px`，否则详情页的「回到顶部」会掉到与它重叠的高度），回到首页由 `onActivated` 重新测量发布。

动作提示统一用 `el-tooltip`（`show-after=300`、`hide-after=0`、`enterable=false`），不要再写原生 `title`：系统提示的延迟与样式和旁边的浮层不是一个观感。详情页按钮与首页卡片右下角的收藏/移除按钮都按这条来；卡片上的按钮贴在海报下沿，`placement` 用 `top`（`bottom` 会压到标题），tooltip 的根是 Fragment，不影响 `.card-action` 的绝对定位。**例外只有三类**：① `Transition` 的直接子节点（「全部关闭」「回到顶部」等）必须是元素，而 `ElTooltip` 的根是 Fragment，包上去会让进出场动画失效；② `el-popover` / `el-dropdown` 的 `#reference` 或默认插槽会被 `ElOnlyChild` 收成**唯一**触发元素，控件外面不能再套 tooltip（日期重置、状态删除、主季切换都属此类）；③ 纯文本省略（集标题、文件名、长季名）保留原生 `title`，它本来就不是动作。另外 `DetailSeason.vue` 集卡片上的集类型标签（点开选择面板）与「更多操作」纯图标按钮只挂原生 `title`，不再套 tooltip：前者本身是 `el-popover` 触发元素，后者只有一个图标，悬浮提示没有必要。给 `el-dropdown` 整个入口加提示时，把 `el-tooltip` 包在 **Dropdown 外层**（不能放进默认插槽），并用 `@visible-change` 在菜单展开时 `:disabled`，否则提示会浮在菜单上方。

### 刷新策略

全量刷新 `Series.refresh()` 的流程为：取消 initialized 标记，清空 Series/Season/Episode 三类实例 cache，请求服务端重新扫描全部系列，用返回的 series ID 过滤 bind cache，重新构造 series 列表并恢复 initialized。成功结果由 `GlobalActions.vue` 通过 `refreshEmitter` 通知首页，首页按当前已加载页数替换展示数组。

**改动卡片外观的写入也要广播**：合并、脱离、图片顺序都走 `refreshEmitter.emit('series', await Series.getAllSeries())`。首页列表是「加载时算一次」的快照，`datas` 是 `shallowReactive` 且卡片按 `id` 复用组件，只改缓存里的系列对象不足以保证封面与叠层重绘；开发态模块热替换还会让首页与详情页各自持有自己的实例缓存。广播带来的是同源快照，两条链路都能收敛。

单系列刷新 `Series.refreshSeries(seriesId)` 只处理目标树：如果目标已缓存，先遍历当前 seasons/episodes 删除对应子实体 cache，再删除 series cache；随后请求服务端刷新该 ID，并重新调用 `getSeriesDetail()` 完整装配。它不会清除关系 bind cache，新的 `setSeasons()` / `setEpisodes()` 会更新已有关系 ref。

**详情页刷新要「打对系列」并「刷新后重取」**：`GlobalActions.vue` 在详情页按 `videoStore.refreshTargetId`（页面进站时声明）刷新，不能用 `playerStore.seriesId`——季详情页那个值是播放记录用的主系列，季被合并进别的系列时会扫到另一个目录。刷新成功后再发 `refreshEmitter.emit('refreshed', { seriesId })`，详情页监听并按 id 重取：`refreshSeries()` 换的是缓存里的实例，页面手里那个旧对象不会自己更新。系列页重取后还要对 `mergedIds` 逐个 `refreshSeries` 再 `loadMembers()`（服务端只扫一条系列，成员是独立目录）。

刷新 API 的错误会向调用方传播，由 `GlobalActions.vue` 统一结束 loading 并显示失败消息。不要在 data 层新增另一套页面提示或悄悄保留一半刷新后的 cache；修改刷新顺序时必须同时考虑三类实例 cache、父子 bind cache 和 initialized 状态。

### 分页、搜索与本地查询

`Series.getSeriesByPage(page, pageSize, keyword?, query?)` 必须先完成全局初始化，再取 `Series.cache` 的插入顺序数组交给 `utils/seriesQuery.ts` 的 `applySeriesQuery()` 完成关键词匹配、过滤与排序，最后用 `paginateSeries()` 本地切片。

- 关键词只匹配 `title` 与 `description`，比较前统一 `toLocaleLowerCase()`，因此大小写不敏感；接口不参与搜索。
- `query` 携带 `sortMode`、`types`、`statuses`、`dateRange`，全部在前端本地生效，服务端只提供全量数据。
- 默认 `sortMode` 为 `date`：月份倒序、同月按名称升序、无上线时间的条目排在最后；`name` 模式下整体按拼音名称排序。
- `Series.querySeries()` 返回过滤排序后的完整列表，`Series.getAllSeries()` 返回未过滤的全量列表（供时间轴构建刻度），二者同样先完成初始化。
- `IndexList.vue` 的列表数据由 `utils/entries.ts` 的 `buildEntryPage()` 现算：**先取全量系列 → 展开条目 → 过滤排序 → 截取到已加载页数**，每次翻页整份替换而不是追加。关键词（`keyword` prop）、过滤条件或展示方式变化时页码归 1 重算，用请求版本号丢弃过期响应。`followDisplayMode` 只由首页开启，搜索页恒按系列（否则同一部作品会出现两张卡）。
- **首页每页条数只按首次进入时的设备形态决定**：桌面 40、移动端 12（移动端两列每行 2 张，首次 12 条够首屏与触底前滚动）。`views/index.vue` 在 setup 时用 `deviceStore.isMobile` 取一次常量 `pageSize` 传给 `IndexList`，**不是响应式 computed**；`IndexList` 也必须在加载后保持已加载列表，**不要 watch `pageSize` 或监听尺寸变化重新加载**——用户明确要求已加载好就不再管，安卓壳页面也不会持续改变尺寸。搜索页固定传 40。`locateSeries()` 的防呆上限按「约 1200 条」换算为 `Math.max(30, ceil(1200 / pageSize))`，移动端每页更小，不能沿用固定 30 页算法。
- 首页按季展示时卡片是 `components/index/SeasonCard.vue`（与 `SeriesCard` 共用 `EntryCard` 骨架，不画合并叠层、不参与拖拽），海报左下角显示所属系列；季卡片的 `mainSeriesId` 是合并组主系列，收藏与「上次看到」都按它落库。两种卡片的跳转目标统一由 `utils/entries.ts` 的 `entryTarget()` 决定：季条目进季详情页 `/season/:seasonId/:name`（末段带季标题，缺标题时兜「季」），系列条目进系列详情页。
- `vite.config.ts` 的 `extendRoute` 给 `:seriesId` / `:seasonId` 加 32 位十六进制约束，**必须幂等**：路由文件热更新时插件会在「已加过约束」的路径上再调一次，直接 `replace` 会拼成 `:seasonId([...])([...])`，正常地址全部落空、页面静默空白。写法是把「已含 `:param(`」当已完成。
- 搜索是独立路由 `/search/:keyword`（`views/search/[keyword].vue`），关键词走路径参数，刷新与分享都能还原结果；输入框的跳转方式由 `utils/search.ts` 的 `planSearchNavigation()` 决定（搜索页内 `replace`、其它页面 `push`、清空后回首页），搜索页卡片以 `replace` 打开详情，返回不会回到搜索页。
- 卡片是 `components/index/SeriesCard.vue`，首页与搜索页共用，`replace` 属性控制 `router-link` 是否替换历史记录。

首页过滤与排序的组件分层、状态持久化与时间轴交互见 `docs/modules/web/index-filter.md`，搜索路由与卡片复用见 `docs/modules/web/search.md`；`shared/` 下的类型枚举与状态枚举同时作为过滤选项的数据源，新增类型或状态时不需要改前端过滤组件。

### 字段更新与请求状态

三类领域对象同时封装字段更新 API 和字段级状态：

- `Series` 通过 `titleRef`、`imagesRef`、`descriptionRef`、`dateRef`、`typesRef`、`statusRef` 暴露各字段请求状态。
- `Season` 和 `Episode` 通过 `titleRef`、`sortRef` 暴露更新状态。
- 标题、描述、日期、图片、类型、状态和排序更新大多采用乐观更新：先修改本地 ref 并打开对应状态，请求失败则恢复旧值，最后关闭状态。
- 乐观更新统一由 `data/common.ts` 的 `patchField(values, status, key, next, commit, settle?)` 完成；字段状态由 `createStatus()` 按键创建，`titleRef` 等 getter 返回布尔值并在读取时建立响应式依赖，组件用法保持不变。
- 标题的 `settle` 固定传 `serverTitle`：标题允许清空，服务端会还原为默认标题（系列目录名、季目录名、文件名去扩展名）并返回实际标题，本地乐观写入的空串必须用返回值覆盖，不能停留在空白标题上。
- `removeDate()` 在服务端删除成功后才清空本地日期；`removeStatus()` 先把本地状态设为 0，失败时回滚。
- 上线时间用 `el-date-picker-panel`（`type="month"`），它的 `modelValue` 只认 `Date`：`DetailDate.vue` 必须经 `utils/date.ts` 的 `toMonthDate()` 把 `[年, 月]` 转成 `Date`。直接传元组会被 dayjs 解析成 Invalid Date，选中的月份不会高亮，面板打开时也不会定位到记录的年月。

图片和类型的 `add/remove/set` 三个方法语义与服务端接口一致，本地乐观值按同一语义计算后再发请求：`add` 在现有值上追加（`utils/series.ts` 的 `mergeUnique()` 去重并保留顺序）、`remove` 从现有值中剔除入参项、`set` 直接覆盖。调用方只传本次增删的项，不要自己先拼出目标数组。类型与图片的追加在服务端也是幂等的，重复提交已存在的项不会写出重复记录。

图片方法的入参是绝对路径（与 `series.images` 一致），发请求前会经 `getSeriesImageName(directory, image)` 转成系列目录内的文件名：服务端图片接口只接受文件名，直接传绝对路径会因二次拼接而查不到文件并被静默过滤。返回值仍以绝对路径写回 `images`，调用方无需自行转换。`updateSort()` 只更新实体的 sort 字段，不会自动重排已挂载的 seasons/episodes 数组。

季详情页的骨架（头图回落、资料回落、集列表复用、播放列表只含本季）见 `docs/modules/web/season-detail.md`；它不新增第二套集列表，`DetailSeason` 通过 `sortable` 开关复用（只有一季，不需要季拖拽）；折叠标题栏保留，它同时是集列表的标题行与吸顶行。

- **空集占位（Bangumi 有、本地没文件）只做电脑端**：占位行与真实集在 `web/src/utils/seasonTimeline.ts` 里混排，**没有占位时原样返回**（不许重排已有季，那个顺序是用户拖出来的）；有占位时整季隐藏集拖拽手柄——行里混着两类节点，拖拽下标与集数组对不上。占位行的「补文件」入口用 `desktopEditable = useEditable() && !useCompactLayout()`，**手机与窄屏一律不渲染**（用户明确要求只做电脑端；这两个按钮在季标题行里，手机上占位会把标题顶成两行）。服务端 `localOnly` 是最终裁判。数据与接口见 [docs/modules/server/episode-slots.md](../docs/modules/server/episode-slots.md)。

季与集的拖拽排序遵循同一套约定：以 `updateSort()` 的布尔返回值判断服务端是否成功，成功后对同容器其余项调用 `syncSort()` 对齐本地 `sort`，再通过 `series.setSeasons()` / `season.setEpisodes()` 回写关系数组；列表必须先复制为本地镜像，不能把 `series.seasons` / `season.episodes` 直接交给拖拽库。

合并组的顺序不能走 `updateSort()`：`updateMergedSeasonOrder()` / `updateMergedImageOrder()` 接收**完整顺序**（季 id、图片绝对路径），服务端会把各系列自己的 `sort` 重编为子序并用返回值纠正本地值；它们同样走 `patchField()` 的乐观更新与失败回滚。仅用于本地对齐的方法只有 `syncSort()`、`syncImages()`，两者都不发请求。`useDraggable` 必须显式传 `clone: (item) => item`：库默认用 JSON 深拷贝被拖拽项，而领域对象内部持有 `Ref`（循环引用）会在 `onStart` 抛错并让失败快照失效。实现细节见 `docs/modules/web/detail-episode-sort.md` 与 `docs/modules/web/detail-season-sort.md`。

读取 API 当前配置失败重试 2 次、间隔 500ms。`single` 的三种语义：`PREV` 拒绝新请求（写操作用，前一个没结束就不发下一个，连点、连拖不会把同一份数据写多遍）；`NEXT` 中断旧请求、只保留最新结果（分页表格、切换筛选条件这类「每次都要展示最新数据」的查询用）；`QUEUE`（默认）全部有效、依次执行。本项目只有写操作显式设置 `PREV`：分页列表不存在同路径并发请求，没有 `NEXT` 使用点，其余请求不设置。变更重试或请求策略时在 API 层统一处理，领域对象继续负责响应式状态、乐观更新和回滚。

### 数据层修改约束

- 页面和组件优先通过 `useVideoStore()` 或现有领域对象方法读取/更新数据，不直接调用 API 后自行拼装另一套对象树。
- 不要直接修改 getter 返回字段或原地替换 `seasons` / `episodes`；关系更新必须调用 `setSeasons()` / `setEpisodes()` 以触发 customRef。
- 新增实体更新方法时必须提供对应请求状态，并明确采用乐观更新还是成功后更新；失败路径不得把本地值留在未确认状态。
- 修改初始化、详情或刷新逻辑后，至少验证并发初始化、首次进入详情、缓存详情、全量刷新、单系列刷新、搜索分页以及刷新后仍打开的详情视图。

## 首页过滤与排序

首页的过滤与排序全部在前端本地完成，状态集中在 `stores/indexFilter.ts`，判定规则集中在 `utils/seriesQuery.ts` 与 `utils/timeAxis.ts`（纯函数，均有单元测试）：

- `IndexFilterBar.vue` 是底部工具条，**桌面两段式**：上段三组「小标签 + 分段控件」（展示 = 按系列 / 按季、筛选 = 标签 / 状态 / 时间、排序 = 上线时间 / 名称，排序靠右），下段是当前筛选方式的选项（标签组或时间轴）整行铺开。标签放控件**左侧**而不是上方：压在控件上方的写法要额外留一行高度，条高被迫到 88px，右侧两组还会被挤成上下两截。
- 标签与状态共用 `IndexFilterOptions.vue`（多选标签组），选项直接来自 `~shared/series-types`、`~shared/series-status`；标签超过一行时默认只露一行，指针悬停后**过滤栏整体向上长高**补出其余行（容器高度 26px → 实测完整高度过渡），**不要再做成绝对定位的浮层**——浮层会整块盖在列表上（用户否过）。
- 时间过滤由 `IndexFilterDate.vue`（内联刻度条 + 固定宽度操作位 + 文字「清除」按钮）与 `IndexTimeAxis.vue`（连续月份刻度、收起态波形概览、悬浮展开完整面板、拖动划选、滚轮缩放）组成，划选逻辑在 `useTimeAxisSelection.ts`。**内容带的 overflow 必须为时间模式显式放开**：宿主的 `.axis-wrap` 只有 26px，面板是「绝对定位向上浮出 112px」，而内容带是 `el-scrollbar`、根与 `__wrap` 恒为 `hidden` / `auto`，不放开就被裁成一条 26px 的薄片（用户报过「弹起后被遮挡」）。只在 `.content.is-date` 上放开（标签 / 状态模式仍靠它横向滚动），窄屏再还原成 `hidden` / `auto`，并把 `--filter-content-max` 抬到 `max(24vh, 136px)` 兜住 132px 的面板。展开面板还要给正的 `z-index`（当前 2）：`el-segmented__item-label` 是 flex 子项、自带 `z-index: 1`，面板用 `auto` 时上排控件文字会透在上面。
- 时间轴维护**可见窗口** `AxisWindow { start, count }` 并只渲染窗口内月份：不要改回原生横向滚动，也不要硬编码刻度宽度（宽度 = `可视区宽度 / count`）。缩放用 `zoomAxisWindow()`（锚点为鼠标位置）、平移用 `panAxisWindow()`，两者都必须收敛在数据范围内。
- 拖动必须保留 `setPointerCapture` 与 `pointerdown.preventDefault()`：否则浏览器会接管拖拽手势，出现「按下没反应 / 拖不出选区」；拖到可视区外沿时由 `onAutoPan` 按帧平移窗口。
- 当前时间范围文案在收起态必须**贴着选区块浮动**（轴上方 2px，`bandTipStyle()` 负责选区靠右时改右对齐，避免溢出），不能再挤到过滤栏右侧占用轴宽；未筛选时才回退成右侧「全部时间」。右侧操作位固定 52px（未筛选放「全部时间」文字、筛选后换成「清除」文字按钮），切换筛选状态不能让时间轴重新分格或刻度跳动，也不能在轴与操作位之间留出没有刻度的空档。
- 清除按钮用文字而不是图标，配色只用中性白描边 + 主题亮色文字与 `rgba(#fff, …)` 背景，不要在组件里复制某套主题的具体色值。
- `IndexList.vue` 的月分割线是深色背景上的提示层：细线与文字都必须亮于背景（当前 `l-5` 线条与数量、`l-6` 月份标题），不要用 `d-*` 深色梯度。
- 收起态柱体只能用白色半透明（选中月份纯白、空档月份更淡），不要用 `d-*` 深色：过滤栏底衬是浅紫半透明，深色柱体会被看成一道脏黑条纹。收起态也不需要深色轨道，靠一条 `rgba(#fff, 0.2)` 基线定位即可。
- `IndexList.vue` 按 `sortMode` 决定渲染片段：按上线时间时用 `groupSeriesByMonth()` 展开成「通栏分割线 + 该月卡片」，按名称时是平铺列表，此时不渲染分割线。
- 桌面过滤栏是 `position: fixed` 的**悬浮条**：以整个屏幕为基准，但四周留白——横向用 `$main-padding`（左对齐侧边栏/顶栏、右对齐内容列右沿，1380px @1440），离底 `--filter-float-gap`（12px），四角 12px 圆角 + 描边 + 柔投影，看起来是一块浮起来的控制面板而不是贴着屏幕边的横条。**不要让它贴满屏幕**（用户否过）。也不能改用负 margin 去铺：`.el-scrollbar__wrap` 有 `padding-left` 且 `overflow: auto`，超出部分会被裁掉（实测左侧一截控件被切在半路），只有脱离文档流的 `fixed` 能跨出这一层。固定定位不占文档流，因此 `.list` 用 `padding-bottom: calc(var(--filter-sheet-h, 76px) + var(--filter-float-gap, 12px) + 16px)` 补位。窄屏回到文档流的 `sticky`（`bottom` 让开标签栏）、圆角收一档、贴边内缩。
- 过滤栏的 `z-index` 必须高于卡片内部的所有层级（`.link` 10、`.drop-target::after` 30、`.merge-badge` 40，当前 100）：`.series-card` 没有自己的层叠上下文，这些子元素的层级会直接与外层比较，过滤栏给太小就会被滚到底部的卡片盖住。同时不能高过拖拽浮层（2600）与 `el-popover`，否则浮层和成员面板会被压到下面。

状态写入 `settings` 表（键见 `config/constants.ts` 的 `INDEX_FILTER_STORAGE_KEY`），刷新页面后保持上次选择；读取时对过滤方式、排序方式、数组与时间范围逐项校验，脏数据回退到默认值。规则细节、状态流与已知限制见 `docs/modules/web/index-filter.md`。

## 首页系列合并

合并把同一作品散落的多个系列聚合成一个入口：拖动一张卡片压到另一张上松手，后者成为**主系列**，前者从列表消失并作为叠层首图留在主系列卡片背后；主系列的详情页会把自己的季与被合并系列的季拼接展示。**不搬迁文件、不搬迁季**，`mergedIds` 只影响展示。

- 合并关系只有一个数据源：主系列的 `mergedIds`（有序数组），成员不保存反向引用。数组顺序既是叠层顺序也是详情页季分组顺序，属于语义数据。
- 可测规则集中在 `utils/seriesMerge.ts`（纯函数）：`buildMergeOwnerIndex()`、`excludeMergedMembers()`、`getGroupMembers()`、`getMergeCovers()`、`getMergeRejection()`；用例在 `test/web/series-merge.test.ts`。
- **卡片封面与叠层都按合并组的最终图片顺序取**：`getMergeCovers()` 先拼「主系列 + 成员」再应用 `mergedImageOrder`，`cover` 是整组第一张（可能属于成员），`covers` 是每个成员在该顺序里的首图，`stack` 是叠层——**除封面来源之外的每个系列**各一张，主系列在前。封面来自成员时主系列补到最靠近卡片的一层，否则同一个系列会重复出现在卡片本体和叠层里。不能退回 `series.images[0]`：用户把成员图片拖到最前后，详情页换了首图而列表页不动。拖拽浮层的海报用同一个值（`coverOf()`）。
- `IndexList.vue` 必须同时持有**全量** `allSeries` 与列表用的 `querySeries` 结果：成员被排除出列表后，叠层仍需要它的标题与首图。
- 拖拽实现在 `components/index/useSeriesDrag.ts`，四阶段 `idle / drag / drop / return`，只做「卡片 → 卡片」的搬运，不接通用拖拽库（其占位与镜像机制会和翻转、飞入、边缘滚动冲突）。
- **拖拽命中靠卡片根节点的 `data-series-id`**：`IndexList` 的 `@pointerdown` 与 `useSeriesDrag` 都用 `closest('[data-series-id]')`；`EntryCard` 骨架不知道系列 id，`SeriesCard` 必须把 `:data-series-id="props.series.id"` 传给 `EntryCard`（与 `data-entry-id` / `data-no-drag` 的属性透传一起保住）。缺了它按下即被 `onPointerDown` 直接放行，表现是「卡片只能点、完全拖不动」；契约由 `test/web/series-drag-contract.test.ts` 守护。
- 卡片海报是原生 `<img>`，按下后移动会先触发浏览器图片拖拽并吞掉后续 `pointermove`；CSS `-webkit-user-drag: none` 与捕获阶段拦截 `dragstart` 两道都要保留。
- **详情页的海报与季一样按合并关系拼接**：`displayImages` 把主系列图片放在前、成员图片按 `mergedIds` 顺序追加，再应用主系列的 `mergedImageOrder`，最后交给 `DetailImage`。三个要点：系列图片对外是绝对路径（服务端按各自目录拼好），跨系列直接拼接即可；合并只发生在展示层，不写回 `images` 字段，脱离后成员图片自然消失；合并组的显式顺序由 `orderMergedImages()` 统一收敛，与服务端共用 `shared/series-order.ts`。
- **首图不能在成员加载过程中重算**：主系列与成员是两次请求，`displayImages` 走的是 `orderDisplayImages()`——`pending` 期间（有成员但未就位）直接用主系列记录的 `mergedImageOrder` 占位，没有显式顺序则用主系列图片。若只按已加载的部分合成，首帧是主系列第一张、成员到达后跳成真正的首图。
- **合并组的季与图片可以跨系列拖拽排序**：季标题手柄不再因合并而隐藏。`commitSeasonSort()` 按是否合并分流——单系列仍提交「移动到第 N 位」，合并组提交**完整顺序**给 `PUT /data/series/:id/merge/seasons`；写入成功后 `syncGroupSeasons()` / `syncGroupImages()` 把全局顺序拆回主系列与每个成员（`syncSort()` + `setSeasons()` / `syncImages()`），保证脱离后各系列自己的顺序等于合并时看到的子序。
- 图片排序入口在海报右上角（多图才出现），打开 `DetailImageManage.vue` 面板；面板只做拖拽与保存，写入通过 `commit` 回调交给详情页，合并组走 `PUT /data/series/:id/merge/images`（绝对路径数组），单系列走既有的 `images/set`。
- 浮层与叠层动画细节、命中检测前提、已知限制见 `docs/modules/web/series-merge.md`。**合并卡片叠层加载态**：`AppImage` 就绪挂 `is-ready`（不改原流光/失败占位），`SeriesCard` 叠层默认 `opacity: 0` 只在主图 `.is-ready` 时淡入；**不要**给 `EntryCard` 的 `.img-wrap` 铺不透明深色底，半透明流光占位要靠后面的页面主题渐变透出主题色，铺深色底会变近黑块；子图加载中只露主题渐变背卡（图片 `opacity: 0`）、失败移除 `<img>` 只留背卡，不把流光/破图搬给叠层。

## 收藏与浏览历史

收藏与历史都只存本机，不经过服务端，也不受设备权限限制：手机与只读设备同样能收藏、能看历史。

- 表结构在 `storage/schema.ts`：`collect_state`（主键与 `seriesId` 同值，`position` 是用户手动顺序，`persistent` 不参与 localStorage 淘汰）与 `history_state`（`viewedAt` 决定列表位置）。**新增表必须同时把 `PLAYER_STORAGE_SCHEMA.version` +1**：IndexedDB 只在版本变化时执行 `onupgradeneeded`，版本不变老库里没有新对象仓库，读写会直接抛事务错误（localStorage 与原生 SQLite 不受影响，后者每次打开都跑 `CREATE TABLE IF NOT EXISTS`）。
- 表映射在 `utils/libraryStorage.ts`：收藏是「一份有序列表」，增删改序都**整表重写** `position` 并清掉不在列表里的行；历史是单行 `INSERT OR REPLACE` 语义，同一部动画再次浏览覆盖旧行而不是追加。
- 排序、去重、上限裁剪、按 id 解析系列都在 `utils/library.ts`（纯函数，用例在 `test/web/library.test.ts`）。历史最多保留 `HISTORY_LIMIT` 条，被挤掉的记录要一并从存储删除。
- 状态集中在 `stores/library.ts`：`collectIds`（有序）、`history`（最近在前）、`lastViewedId`。列表只存 id，系列对象由页面在挂载时按 id 解析——`Series` 的实例缓存是普通 Map，塞进 store 既拿不到失效通知，也会被 Proxy 包一层。
- 详情页的 `series` 初始是 `{}` 占位（要等 `getSeriesDetail()` 回来）。传给子组件前必须给默认值：`DetailCollect` 的 `series-id` 用 `series.value.id || ''`（它的契约就是「未加载 = 空串，按钮不响应」）。直接传 `undefined` 会让 Vue 报「必填 String prop 收到 Undefined」。
- 新收藏**追加在末尾**，不插到最前：用户排过序的列表不该因为一次收藏被整体顶开。`reorderCollect(ids)` 只接受与当前集合完全相同的一组 id，缺项或重复直接忽略。
- **浏览记录的写入时机只有一个**：`components/detail/VideoBox.vue` 的 `setVideo()`。所有播放入口（点集、上一集/下一集、连播、播放器内选集）都经过它；系列 / 季 / 集由 `player.setVideo()` 的 `session.markPlayed()` 写进 `series_state`，历史顺序在同一次调用里由 `library.markViewed()` 补。**不要在详情页挂载时记录**——只是打开看看不该算「看过」，否则历史页会被假浏览塞满、首页标注也会乱跳。
- **记录键必须是「展示入口的主系列」**：合并组的成员季会同时出现在系列详情页与季详情页，两页传给 `VideoPlayData.seriesId` 的必须是同一个 id（主系列）。用成员系列 id 写时，`series_state`、`episode_state` 与 `history_state` 会各存一份，同一集的进度与「最近观看」在两页互相对不上。季详情页用 `utils/seriesMain.ts` 的 `mainSeriesIdOf()` 反查（与首页 `buildEntries()` 共用同一套口径）；`season.seriesId`（归属系列）只用于取季资料、刷换源与图片上传，不要拿它写播放记录。
- 首页列表的「最近浏览」标注由 `IndexList` 的 `markLastViewed` 开关控制（只有首页开启，搜索结果是临时视图）；`SeriesCard` 的 `lastViewed` 只加左上角胶囊与海报外圈，不改动卡片结构，`pointer-events: none` 不能去掉。视觉上**必须靠明度/色相跳变，不能同色叠加**：胶囊是深色玻璃（`rgba(10,8,18,.78)` + 白色文字 + 呼吸圆点），外圈是 `3px` 纯白描边 + 深色分界 + 白光呼吸。前一版用主题色/提亮色描边，在主题色系的页面底和海报上都几乎看不见；再前一版用浅色胶囊，看着像洗白的贴纸（都返工过）。圆点取主题 map 的 `l-5`（40% 白 + 主题色）而不是 `color-mix(var(--theme), 大量白)`：5-6px 的点会被看成白点，换主题也看不出。`last-viewed-ring` 与 `last-viewed-pulse` 在 `prefers-reduced-motion` 下关闭；拖拽落点与多选态（`:not(.drop-target):not(.is-selecting)`）不画外圈，避免和落点/选中态混淆。
- 首页进入时若有历史，弹 `ElNotification`（「继续上次观看 / 作品名 / 定位」，10s 自动消失），同一部作品一次会话只提示一次。**提示只属于首页**：路由离开时立刻关掉手里的句柄（`onBeforeRouteLeave` 比 `onDeactivated` 早，详情页分包加载的几百毫秒里不会跟着飘过去），`onDeactivated` / `onUnmounted` 兜底；标题是异步取的，回来时若已离开首页就不弹、也不标记「已提示」（下次进首页还能提醒）。关闭只关自己那一条，不要用 `ElNotification.closeAll()`——错误提示可能正开着。定位走 `IndexList` 暴露的 `locateSeries()`：先按页补到目标出现（目标可能在第二页或更后），再滚动到卡片中间；被当前筛选排除时返回 `false`。**不得与用户抢滚动**：翻页或滚动途中出现 `wheel` / `touchstart` / `touchmove` / `pointerdown` / `keydown` 就中止，滚动用 rAF 逐帧写 `scrollTop`（`scrollTo({ behavior: 'smooth' })` 启动后取消不掉）。通知的深色主题覆写在 `assets/elements/notification.scss`（ElNotification 挂在 body 上，scoped 样式命中不到）。倒计时进度条用 Element Plus 2.14 起自带的 `progress` 属性（`{ strokeWidth: 3 }`），不要自己写动画：它内部按 `duration` 算百分比，悬停时和关闭计时一起暂停；默认蓝色主色 + 浅灰轨道在深色主题里很突兀，必须按主题覆写，并且**内缩**（`left/right: 10px`、`bottom: 7px`），贴在最外沿会被看成 1px 描边的一部分。
- 卡片上的操作统一放**右下角**（右上角是合并角标、左上角是最近浏览/多选标记）：`SeriesCard` 的 `collectible`（首页）与 `removable`（收藏页取消收藏、历史页删除记录）。桌面默认 `opacity: 0`、悬停整张卡片才出现，但**已收藏（`is-active`）必须常显**，否则扫列表分不出哪些收藏过；`device.coarse-pointer` 下全部常显。按钮必须带 `data-no-drag`，否则首页按下会被 `useSeriesDrag` 当成合并拖拽的起点。
- 多选与批量删除走 `utils/useBulkSelect.ts`：`start / end / toggle / toggleAll / requestRemove`，`requestRemove()` 第一次只切到确认态（4 秒自动复原），第二次才执行，删除动作本身留在页面。
- 多选模式下点击卡片只切选中：拦截必须放在 `.series-card` 的**捕获阶段**（`router-link` 的导航在冒泡阶段执行，`preventDefault()` 已经来不及），并且只拦 `.link` 内部，合并角标等控件照旧可用。进入多选后要同时用 `option('disabled', true)` 关掉拖拽排序（`useDraggable` 的选项只在初始化时读一次）。
- 列表栅格（含收藏/历史）统一用 `scss/mixin/series-grid.scss` 的 `grid`，标题行工具栏用 `scss/mixin/list-toolbar.scss` 的 `toolbar`，不要在两页各复制一套列数或按钮样式。

## 详情页文本编辑

`components/common/TextEditor.vue` 是唯一的文本编辑组件，`showEditIcon` 默认 `false`：默认不渲染内置图标，由外层提供更稳定的编辑入口，需要内联编辑时才显式开启。`hideEditIcon` 用于强制隐藏图标，配合 `v-model:editing` 暴露的编辑态，外层可以在「进入编辑或保存中」把入口收起来、保存完成后再显示。

- 系列标题：详情页顶部标题（`views/[seriesId]/[name].vue`）内联使用 `TextEditor` 并开启 `showEditIcon`，图标字号单独收敛到正文尺寸；标题清空后由服务端还原为系列目录名。
- 剧情简介：编辑按钮在「剧情简介」标题右侧（`DetailDescription.vue`），通过组件暴露的 `edit()` 触发，不再跟随段落文本移动；按钮用 `editing || status.modifyDescription` 控制显隐，编辑与保存期间图标隐藏。
  长简介折叠（桌面与窄屏共用一套）：超过 6 行默认收起，按钮在文案末尾，「展开全部」/「收起」切换。折叠状态、`measure()` 与按钮都只有一份，窄屏分支只覆盖点击区高度；**不要为桌面再写一套折叠**。行高用 `Range.getClientRects()` 按 `top` 聚类实测（同一个行框常被拆成多个矩形，直接取前两个的差会得到 0，`measure()` 会静默失效）；`useResizeObserver` 只在宽度变化时重测，且仅当内容放得下时强制展开，不能覆盖用户手动展开的状态。
- 季标题、集标题：`DetailSeason.vue` 内联使用 `TextEditor` 并开启 `showEditIcon`。集标题图标在可悬停设备上随卡片悬停出现，触屏常显。两者都嵌在可点击区域里（折叠面板头部、点击即播放的集卡片）；编辑集数或集标题期间，卡片点击不得拉起播放器，标题失焦先于点击时还要保留本次指针点击的编辑态。**集数输入框没有确认按钮，失焦（blur）自动保存、Enter 保存、Esc 取消**；保存前先比较新值与 `episode.episodeNumber`，没变化只退出编辑、不发请求。点卡片空白处这一下先结束编辑、不播放，否则表现为「点了没反应」；打开编辑就要聚焦并全选输入框（Enter / Esc 挂在输入框上，不聚焦收不到）。Enter 保存后输入框随即卸载、Esc 先清编辑态，晚到的 blur 由「编辑目标仍是本集且不在请求中」的守卫拦掉，不能重复发请求。非编辑态保持原有播放行为。**编辑态还要停掉 `keydown` 冒泡**：`el-collapse` 头部把空格 / 回车当展开折叠快捷键，不停就会「空格没输进去、面板先合上」（`TextEditor` 里的 `onKeydown`，只 `stopPropagation`、不 `preventDefault`）。
- 四个入口都遵循同一写入流程：本地 trim → 调用领域对象 `updateTitle()` / `updateDescription()`（乐观更新 + 失败回滚）→ 由数据层的请求状态驱动加载态。组件内不直接调用 API。
- 空值语义见根 `AGENTS.md`「可编辑文本字段的空值语义」：**标题为空恢复默认标题、描述为空清空描述，组件不得拦截空值提交**，也不要自行计算默认标题。

## 全局对话框

弹窗统一走 `utils/dialog` 的 `openDialog()`，返回 Promise：内容组件 `confirm(data)` 时 resolve，取消、右上角、Esc、路由切换时 reject（`DialogCanceled`）。实现细节与清理点见 [docs/modules/web/dialog.md](../docs/modules/web/dialog.md)。

- **内容永远是组件**：`openDialog({ component, componentProps, dialogProps, title })`。页面里不再出现「打开状态」布尔值和关窗后的 `reset()`，状态随应用销毁一起释放。
- 内容组件通过 `dialog` 属性拿控制器：`confirm` / `cancel` / `setButtons` / `closable` / `unclosable`。页脚按钮按当前状态**整组替换**（`setButtons`），不要逐个显隐——两步流程的按钮集合完全不同，逐个开关最容易漏掉残留。
- **简单二次确认用 `utils/dialog/confirm.ts` 的 `confirmDialog()`**（`title` / `message` / `confirmText` / `danger`，返回 `true/false`，不抛错）。**不要用 `ElMessageBox`**：它挂在 `body` 上、读的是 Element 默认亮色变量，不在 `assets/elements/dialog.scss` 的覆盖范围内，深色主题下就是一块白底方块，还会跑偏。
- 对话框挂在一个**独立的应用**里：拿不到主应用的 `provide`、没有路由，需要的数据在打开时作为属性传进去；Pinia 用 `stores/pinia.ts` 的共享实例，其余 `el-*` 组件与 `v-loading` 由编译期解析，不受影响。
- 关闭动效结束后 `unmount()` 并移除容器。**卸载前必须调 `releaseDevtoolsApp()`**：Devtools 会为每个应用在 `window.__VUE_DEVTOOLS_KIT_PLUGIN_BUFFER__` 压一条记录，卸载不会自动清，每条都抓着应用与组件树，反复开合会让浏览器内存持续上涨。
- `router.afterEach` 统一 `closeAllDialogs()`：对话框不在路由树里，切页不收会盖住新页面。调用方必须 `catch` 掉取消，把「用户取消」与「真的失败」分开。
- 只保留当前用得到的控制面。需要 `getRef`、运行时改 `el-dialog` 属性时再按需扩展，不要先建一套通用 API。

## 全局抽屉

长表单（多步骤、要占满高度）走 `utils/drawer` 的 `openDrawer()`：与对话框同一套 Promise 语义（`confirm` / `cancel` / `DialogCanceled`）、同一套独立应用挂载与 Devtools 清理，只把容器换成 `el-drawer`。

- **抽屉没有 footer 插槽**：页脚按钮由内容组件自己渲染（新建系列用 `.footer` 固定在底部），因此 `openDrawer()` 不接收 `buttons`，内容组件也不要调 `setButtons`（接口保留但为空实现）。
- 宽度传「理想值」（`size: '720px'`），上限与窄屏由 `assets/elements/drawer.scss` 收口：`max-width: 82vw`，手机铺满。不要在每个调用点算视口。
- `router.afterEach` 同时调 `closeAllDialogs()` 与 `closeAllDrawers()`。
- **抽屉里的必填项靠校验，不靠禁用按钮**：`el-form` + `utils/formRules.ts` 的 `requiredName()`（trim 后判空——Element 自带的 `required` 认为 `'   '` 是非空字符串，纯空格能一路提交到服务端）。留空时「下一步 / 创建」**不要置灰**：点下去把错误贴在字段下方；禁用的按钮点不动、也不说原因，用户只能自己猜。
- **目录名判重必须在提交前做，且「已有名字」优先于名称策略**：`utils/formRules.ts` 的 `directoryNameRule()` 先查磁盘上已有的名字（`/data/library/entries` 的 `directories`）再跑 `checkEntryName()`——库里真实存在带全角 `？`、超长日文的目录名，按新名字的规则它们「不合法」，拦下就等于让用户没法选已有系列。季目录名用 `uniqueNameRule()`，比的是**目录名**（`directoryNameOfPath(season.path)`）而不是季标题。名称规则本体在 `shared/entry-name.ts`，与服务端 `normalizeEntryName()` 同一份。
- 什么时候用抽屉：内容需要滚动、步骤之间来回改、与页面内容并排看（「添加动画 / 添加季」，见 [docs/modules/web/create-entry.md](../docs/modules/web/create-entry.md)）。单纯的短确认仍用对话框。
- 入口统一走 `components/common/FloatingTools.vue`：页面用 `utils/createEntryRegistry.ts` 的 `useCreateEntryAction()` 注册文案与动作，工具组只读注册结果；不要再在顶栏或标题行加平行按钮。**工具组不做「展开菜单」**：「添加」是单动作，点了直接执行；「回到顶部」滚过阈值后自己从添加按钮**下方**弹出来（`padding-bottom` 预留一格 + `Transition` 弹性入场），不需要先展开——展开式浮层比收起态高出一截，会压住首页底部工具栏（用户否过）。**注册表按「自己的路由名」归属，不是按栈顶**：首页在 `keep-alive` 白名单里，切走只挂起不注销，它的登记会一直留在表里——只看栈顶的话，收藏 / 历史 / 设置 / 搜索这些没登记过的页面会继承首页的「添加动画」（实测踩过）。四条红线：① 每条登记带 `route`，读取只认与当前路由同名的那条，没登记就是 `null`（失败关闭：新页面忘了登记只会没有按钮）；② **路由名必须在 `setup` 时取一次**，不能在写登记的 `watchEffect` 里读当前路由——`watchEffect` 是 pre-flush，首页切走时它先于 `onDeactivated` 重跑，读到的是新路由名，会把首页的按钮登记到目标页名下（表现为「第一次切页仍在、第二次才消失」）；③ 页面卸载只删自己那条（`owner` 是每次调用的 `Symbol`）、挂起（`isDeactivated`）时不写登记，回到该页由 `onActivated` 重新登记；④ 写登记不许读到它自己写的响应式值，否则多页同时存活时互相触发成死循环（Vue 报 `Maximum recursive updates exceeded`，按钮文案卡在旧值上）——用 `triggerRef(tick)` 通知而不是 `version.value++`。
- **下载任务**：抽屉里的「本季下载」块 + `api/download.ts`，见 [docs/modules/web/source-search.md](../docs/modules/web/source-search.md)。三条硬约定：① **进度不会自己动**——服务端没有轮询，只有「刷新进度」按钮触发 `POST /data/downloads/refresh`，刷新时下完的任务顺手入库；② `subscribeDownloadProgress()` 只用于合并服务端推来的快照（自动落位、其它窗口），别当实时进度条用；③ 入库通知按 taskId 去重，`onTaskPlaced` 会触发详情页重取系列（换源还会 `applyIdMap`）。
- **从蜜柑获取**：与上传同一个「新增」下拉（`el-dropdown`：上传本地文件 / 从蜜柑获取），抽屉是 `SourceSearchDrawer`，流程与边界见 [docs/modules/web/source-search.md](../docs/modules/web/source-search.md)。硬约定：① 列表接口不含磁力，磁力在点动作时才 `POST /data/sources/resolve`（服务端按 hash 缓存 10 分钟）；② 分组与排序在 `utils/sourceList.ts` 里做纯函数处理，**组名与顺序以站点为准**（服务端番剧页 `groups` + 按组 RSS 标注的 `subgroupId` / `subgroupName`），不要用标题前缀当组名或反推归属——实测站点的「Kirara Fantasia」组下全是 `[黒ネズミたち]`，缺左括号的 43 集与 `EP27 v2` 只有按组 RSS 能准确归组；映射不到时「未标注字幕组」排最后；③ 结果按字幕组切成 **tab**，记忆的那个组**排最前 + 默认选中 + 带「上次」角标**，但它是排序不是过滤——其它组必须能点开（用户明确要求「记忆字幕组，但不是只显示一个」）；④ 「上次来源」写 `settings` 表、按**系列**存（`download.source.<seriesId>`），记站点的 `subgroupId` + 组名（不是 `PublishGroup` id，那是另一套体系）；`rememberableGroup()` 有站点映射时只认条目 subgroup 字段、不写发布者前缀，`reconcileLastSource()` 在打开/搜索后按本次条目映射与站点字幕组列表（`groups`）把旧的前缀错记录纠正为站点组；⑤ 抽屉标题必须写明数据源（「从蜜柑获取 / 从蜜柑更换片源」），正文再补一行「数据源 · 域名 · 覆盖范围」，服务端没补全时如实写「仅关键词命中」，不许声称「全部字幕组」；⑥ 番剧页或按组 RSS 取不到时 tab 退回按标题前缀分组，数量可能比站点多一个（合作发布），不要为此硬凑。
- **上传（只做电脑端）**：视频入口在季标题行、图片入口在海报右上角的图片管理面板，一律 `useEditable()`（电脑形态 **且** 管理权限）——用户明确要求所有文件上传不考虑移动端，手机与只读设备上连入口都不渲染。**不要改用 `useCanManage()`**：它只回答权限，手机配了管理码也会显示。流程、续传与图片上传见 [docs/modules/web/upload.md](../docs/modules/web/upload.md)。四条硬约定：① 上传接口一律带 `silentError: true`，错误由对话框内联显示（否则浮层与对话框各弹一次）；② 分片大小只能用服务端下发的 `chunkSize`，前端换尺寸会让偏移全错；③ 进度条自绘（`.track` / `.fill`），**不要用 `el-progress` 的 `status`**——它把完成态强制染成 Element 绿色，且条身颜色在对话框主题里改不动；④ 图片上传返回的是 `.img/` 引用，挂进图集顺序前必须用 `imageRefToPath()` 转绝对路径，反向则用 `getSeriesImageName()` 转引用——**引用一律用 `/`**，反斜杠形式的 `.img\a.jpg` 会被服务端 `isImageReference()` 整条丢弃（请求 200、顺序却没写进去）。
- **换源有两个入口**：集卡片的「更多」菜单里，「更换片源（上传文件）」给 `UploadVideoDialog` 传 `replaceEpisodeId` / `replaceEpisodeTitle`；「用本季已有文件换源」（`replace-local` + `ReplaceSourceDialog`）选一个已在季目录里的文件（迅雷这类外部客户端的产物），服务端复用同一套换源逻辑，只是新文件不再经过上传。两者落位后服务端都会改集 id。收到 `result.replace` 必须**立刻** `applyIdMap(getStorageDatabase(), info.idMapPatch)` 再重取系列——不等刷新，否则这一集播完写的还是旧 id。被替换的集正在播时先 `VideoBox.close()`；续传登记表的键要带上目标集 id，否则同一季里给两集换同一份文件会互相覆盖。
- **不要露原生滚动条，也要给 `el-scrollbar` 的条子让位**：**滚动区一律用 `el-scrollbar`，禁止原生滚动条**——不要写 `overflow-y: auto` / `overflow: auto` / `scrollbar-width: thin` 去露一条系统滚动条，原生滚动条不受主题控制（Windows 上是带箭头的灰轨道，与深色面板不搭），这条同样适用于对话框内的数据面板、列表与浮层。`el-scrollbar` 的竖条是覆盖层（`absolute`、宽 6px、`right: 2px`），不占布局；滚动区里若有贴右文字（「共 N 条」「N 部」之类），必须给 `__view` 留 8px，否则被啃掉最后一截，看起来像「这一块自己多了个滚动条」。**「占满剩余高度」的滚动区**（抽屉/对话框里 flex 列的最后一段，如请求数据面板）用 `flex: 1 1 auto; height: auto; min-height: 0` 把高度交给 flex，不要写 `max-height`——写死 `calc(80vh - N)` 这类公式会和并排列的实高对不上，底部留出一截空档；「内容定高」的滚动区（图片池）才用 `max-height` 属性。并排面板要撑满整列高但内容不能撑高行时，把面板 `position: absolute` 填满 stretch 后的父列（`SyncDialog` 的 `.sync-inspector`），不要靠公式去凑高度。**面板头部固定、只滚内容**：标题栏与收起按钮放在滚动区外（滚动区只包内容），不要把整个面板做成滚动容器，否则表头和按钮会跟着内容滚走。窄屏里高度由 `var()` 给出时（如过滤栏内容带 `max-height="var(--filter-content-max)"`），桌面上这条变量不存在、声明失效退回 `none`，只是「不限高」，**不等于「不裁剪」**：`el-scrollbar` 的根与 `__wrap` 恒为 `hidden` / `auto`，里面有绝对定位向上/向侧溢出的浮层（时间轴的展开面板就是）时，必须在那一层显式写 `overflow: visible`，否则会被裁成滚动区自身的高度。局部横向条（如图片排序条）用 `scrollbar-width: none` + `::-webkit-scrollbar { display: none }` 藏掉原生灰条，不要只写 `scrollbar-width: thin`——Windows 上仍是一条与深色界面不搭的浅色轨道。
- **图片顺序用排序条，不要在网格上拖**：`VueDraggable`（`vue-draggable-plus`）只绑「已选」数组，拖动直接改数组即改提交顺序；网格点选负责加入/取消，已加入的打勾。排序条上的移除钮靠 `filter=".remove"` 排除，否则按下 × 会先启动拖动。有多个图可选时（`imageSizes` / `imageRefs`）都按这套结构，不要为单个场景另造一套拖拽。

## 详情页 Bangumi 同步

图片下载接口每次最多接收 `BANGUMI_IMAGE_SUBJECTS_MAX`（`shared/bangumi-images.ts`，前端与 `schema/images.ts` 共用这一份）个 `subjectIds`；确认同步时先按系列和规格分组，再由 `splitDownloadGroups()` 把每组拆为不超过该上限的请求，所有批次的下载映射汇总后才写入资料。

`ImagePicker.vue` 的 Bangumi 图池按尺寸切换，每次只展示当前尺寸在所属条目中的图片；批量按钮显示当前规格“已选/可选”，未全选时补选、全选时取消。图池与已选区各自使用 `el-scrollbar`，弹窗自身不滚动，页脚确认与取消按钮保持可见。

剧集确认行的单个勾选框同时涵盖标题、类型、集数数字与合并区间；预览必须分字段显示变化原因，集数用区间文案（`未设置 → 1-3`、`6 → 清空`）。旧集没有独立集数数字时，即使标题相同也可勾选以补写官方集号，不能把这一行标成“替换原标题”；对不上官方剧集的集勾选后会被清空集号。**集号 `0` 是有效数字**：预览显示 `未设置 → 0` 并提交 `episodeNumber: 0`（不是清空），详情页行首显示「第 0 集」，样式判断用 `isUndefined()` 而不是真值判断。

匹配步骤的条目多选框**直接展示全部已选标签**（不折叠成「+N」），选中项多了就让控件换行，方便逐个核对与移除；输入只用于筛选候选，选中后清空输入（`reserve-keyword=false`）。检索参数（页数、成员关键词、自定义关键词、两份补充说明 `matchHint` / `alignHint`）存在 `bangumi_search` 表（`utils/bangumiSearchPreferences.ts`，主键 `series:<id>` / `season:<id>`），**系列页与季页各存一行**：在季页改页数不会改掉系列页的习惯，不再按「季归属系列」共享。表是异步读的，`useBangumiSync` 先渲染默认值、读到后再回填，回填那一轮不触发保存（`applyingPreferences`），否则默认值会把上次的条件冲掉；读取期间用户已改过输入时以用户输入为准并补存一次。季级没有成员关键词：检索接口不接受，读写都归一成空数组，`keywordOptions` 也为空。表不可用时使用默认值，不影响同步请求。

`components/detail/BangumiSync.vue`（系列页）与 `SeasonBangumiSync.vue`（季页）只是标题行右侧的入口（打开对话框 + 处理结果），对话框内容拆在 `components/detail/bangumi-sync/`：`SyncDialog.vue`（步骤条、三步面板、页脚与请求数据面板切换）、`BangumiDataPanel.vue`（查看请求数据面板，只读展示所有已发出请求的原始响应，与主流程同级并排）、`MatchStep.vue`、`ProfileStep.vue`、`PreviewStep.vue`、`SyncHint.vue`、`SearchScope.vue`、`ImagePicker.vue`（图片选择），流程与派生状态在 `useBangumiSync.ts`。**流程只写一份**：`useBangumiSync()` 接一个 `BangumiSyncScope { kind, key, seriesId, seriesPath, snapshot, match, preview, apply, downloadImages }`，`scopes.ts` 的 `createSeriesScope()` / `createSeasonScope()` 负责接线（季级预览由 `utils/seasonBangumiSync.ts` 适配成一季的系列形状，提交时再拆成平铺的一项），面板按 `scope.kind` 收敛文案与「系列信息」分组。**同步只面向电脑端**：入口用 `useEditable()` 判定，手机上不渲染，面板也不做窄屏适配。**步骤切换时各步骤独立记录滚动位置**：`SyncDialog.vue` 按 `step:started` 记住每块滚动区的 `scrollTop`，首次进入的板块从顶部开始，回过的板块恢复上次位置。服务端对接 `POST /data/series/:id/bangumi/*` 与 `POST /data/season/:seasonId/bangumi/*` 两组三段接口，接口与推断规则见 `docs/modules/server/bangumi-sync.md`，面板自身的流程、差异规则与布局约束见 `docs/modules/web/bangumi-sync.md`，变更记录见 `docs/changes/web/2026-11-27-bangumi-sync-ui.md`。

- **打开对话框不检索**：面板先显示说明（这次会检索哪些季、含哪些合并系列），点「开始同步」才发 `match`。`match` 会请求 Bangumi 并可能调用模型，点开就发不可接受；`describeSyncFooter()` 的 `started: false` 分支只给「取消 / 开始同步」。
- **请求数据面板展示所有请求的全部原始数据**（不是只展示选中/对齐后的条目）：`MatchResult.searchRequests` 按关键词与页序列出每一页的原始搜索行（未去重、未过滤、含重复与失败请求及错误原因），`PreviewResult.subjectRequests` 列出每个被请求条目的原始详情与全部原始剧集（含未参与当前季对齐或请求失败的条目）；字段由服务端真实请求时记录，前端不重算、不裁剪。面板头部（标题与收起按钮）固定在滚动区外，只有内容区用 `el-scrollbar`：面板绝对定位填满 `.sync-inspector`（由 `align-items: stretch` 撑到与主流程等高），滚动区用 `flex: 1 1 auto; min-height: 0` 吃掉头部之外的全部高度，底边与主流程对齐不留空档，窄屏堆叠时由 `.sync-inspector` 的固定高度 `38vh` 给出；关闭按钮用 `DArrowLeft` 图标（面板在右侧，箭头朝左表示收起）；`.sync-dialog` 用 `align-items: stretch` 让右侧面板与主流程等高，`border-left` 分割线撑满整行；顶部「Bangumi 数据」开关展开态为 `is-active`（主色实底 + 粗体），与收起态描边样式明确区分，动作提示统一 `el-tooltip`。
- **搜索范围是每次匹配的参数**：`SearchScope.vue` 提供一行 12px 的小字入口「搜索范围 N 页」，点开浮层选 1–5 页（默认 1，边界在 `shared/bangumi-search.ts`，`defineModel` 的默认值也用该文件的 `DEFAULT_BANGUMI_SEARCH_PAGES`，不要自己写 1），值存在 `useBangumiSync` 的 `searchPages` 里随 `match` 发出，重新匹配沿用当前值。不要放进设置页：候选规模取决于名字的同名作品数量，逐次选择才有意义。浮层文案必须写「每个关键词最多 N 条」——候选池是关键词数 × 每关键词条数，写成「最多 N 条候选」会被读成总数。**只做弹出层**：说明页在步骤条下方右对齐，匹配页通过 `SyncHint` 的 `#extra` 插槽与「补充说明」同一行；无论补充说明是否展开都不能常驻占位（会挤压输入框或结果区）。触发器固定在行末、「收起」放在输入框下方，保证展开前后位置不位移。选中即写值并收起，Esc 与点击外部都要能关。**成员关键词逐个勾选**：浮层列出 `member-titles` 的每一项，**默认一个都不勾，此时只搜主系列标题**（目录名不参与检索）；不要做成「全加/全不加」的开关——成员之间差别很大，有的只是同名前缀、勾了纯浪费，有的确实是另一部作品。**季级不渲染这个分组**：`keywordOptions` 为空，季级接口没有成员关键词参数，候选也只有这一季自己的标题，显示了只会让人以为勾了有用。
- **重新匹配 / 重新对齐不重复请求 Bangumi（前端会话缓存）**：`utils/bangumiRequestCache.ts` 在当前 CSR 页面生命周期内常驻两份 LRU 缓存——搜索页按 `keyword|offset`（上限 200，行压缩到匹配 / 面板所需字段）、条目按 `subjectId`（上限 100，完整详情 + 全部原始剧集），写入或命中都提升为最近使用，超限才淘汰最久未用；只记成功请求。`loadMatch()` 带 `searchCacheFor(keywords, searchPages.value)`，`loadPreview()` 带 `subjectCacheFor(...)`，服务端命中跳过 Bangumi 并在请求记录上标 `cached: true`；只有新增关键词、页数或回到第 1 步新增条目才补请求。缓存不落库、不跨刷新；请求数据面板只在当前展示的请求能实际命中至少一项缓存时显示本次命中计数与「清除缓存」（`clearBangumiRequestCache()`，分页请求任意一页命中即可，判定用 `countSearchCacheHits()` / `countSubjectCacheHits()` 且不提升 LRU），`cached: true` 的记录带虚线「缓存」标记。
- **服务端通知统一走一条 SSE**：`@/event/bus` 的 `subscribe(name, handler)` 复用同一个 `EventSource`（`/data/events`），最后一个订阅者离开自动关闭；系统信息与匹配进度都在这一条上，不要各自 new 一条。事件名只能用 `shared/events.ts` 里的常量。
- **匹配进度靠事件**：`useBangumiSync` 在请求开始前订阅 `bangumi.match.progress`、按 `seriesId` 过滤，文案由纯函数 `describeSearchProgress()` 生成后传给 `MatchStep` 的 `.progress`，`finally` 里退订并清空。`rows` 是去重前的原始条数，文案写「已取回」而不是「候选」；进度只是增强信息，不能影响匹配主流程。
- 对话框分三步：第 1 步确认「本地季 → Bangumi 条目」的对应（AI 已给出建议，可改可清空），第 2 步确认系列标题与封面、逐季资料与「是否独立成卡」，第 3 步确认集标题、集类型与整体重排。`apply` 只在第 3 步点确认后调用一次。**系列标题、主季与季资料只在第 2 步出现，季标题与集标题只在第 3 步出现**——同一个字段两屏都能改，用户无法判断哪一处是最终提交值。第 2 步每个系列 tab 的「系列标题」是该系列自身的字段（初值 = 当前标题，只有改过才进 `apply`）；标题不从条目标题自动推断，候选只是「用条目名」快捷填入，改坏了要有「恢复原标题」退路。同一屏还有「主季」单选：候选只列该系列在本次预览涉及的季，初值 = 当前主季，未手动改选时保留当前主季（即使不在本次候选里），仅此前没有主季时落到第一季——**此前没有主季的唯一季因此默认选中**（新系列同步完就把它设为主季）；`el-radio-group` 的间距要加在它自己身上（外层 `gap` 只推整体），只有一季时禁用但保留选中态。
- **第 2 步只收录绑定条目的季**：服务端 `runPreview()` 直接过滤没有 `subjectIds` 的季，前端不靠隐藏实现。未绑定的季留在第 1 步的「并入」选择器（设计 `02` 5.1）。每行都有「独立展示」开关：勾选提交 `asEntry: true`，取消表示保持原归属；已独立的季该开关禁用。
- **资料字段各自独立勾选**：只写标题、不写简介是合法组合，设计里没有「必须填齐才能独立」的限制；空简介、无日期、状态 0、无类型默认不勾，避免把缺失写成清空。
- **同步快照必须整对象传季**：`BangumiSync.vue` 的 `loadMembers()` 直接 `[...member.seasons]`，不要手工挑字段——`buildCurrentSnapshot()` 要读的字段少挑一个，那一项就永远判成「有变化」，二次编辑时已保存的值会变回「待更新」并被重复写入（曾经只挑了 id/images/episodes，成员季的简介、日期、类型、状态、归属全成了空值）。
- **图片池这类长列表用 `el-scrollbar`**，不要写原生 `overflow: auto`：原生滚动条不受主题控制，Windows 上是带箭头的灰轨道。
- **图片在第 2 步按节点选**：每个分组的第一行是「封面图片」行：行内直接铺 48×64 的小图（首图标「封面」）+ 虚线「添加 / 修改」格子，点它打开 `ImagePicker.vue`（Bangumi / 已有 两栏 + 已选区）。Bangumi 候选由 `imageSubjectsForNode()` 按节点过滤：系列节点只汇集自己所属季绑定的条目，季节点只看本季条目；图片池在常规桌面视口可同时显示三行。**图片的落盘系列按节点取**（`nodeTargetOf(nodeKey)`）：主节点用主系列，季节点用**它自己**的系列（预览里的 `seriesId` / `seriesPath`）——合并组里成员季有自己的目录与 `.img`，季图集引用相对自己那个目录，全下到主系列会让 `apply` 整次被拒；`ImagePicker` 的「已有」列表与缩略图地址同理，不能一律用主系列。**不要把入口做成分组头右侧的按钮**——图片属于这一组的内容，混在标题栏里既不显眼也难判断改的是谁。远程图只记 `subjectId + size`、**选中时不下载**，点「应用」时才走 `POST /series/:id/images/download`（入参按「系列 + 尺寸」分组：同系列内跨节点去重、不同系列各存一份，结果按 `bgm-<id>-<size>.<ext>` 前缀回填并按系列存）。已选区可拖动排序，**顺序即最终图集顺序**，首张为封面。已选区默认用当前图集预填（`prefillImagePicks()`，绝对路径还原成 `.img/` 引用）：覆盖语义下留空会让「补一张封面」变成「替换整个图集」。纯逻辑在 `utils/bangumiImagePick.ts`：`remotePicksOf()` / `collectDownloadGroups()`（按「系列 + 尺寸」分组，避免 `subjectIds × sizes` 下载出没人引用的组合）/ `mapDownloadResults()` / `resolvePicks()` / `applyImagePicks()`（**按文件名**与快照比较，且不修改传入的 `input`；只有图片变化时补出写入项）/ `countChangedImagePicks()`（页脚只统计会变的节点）。**下载失败先不写库**：`submit()` 在 `apply` 前跑下载，有未解析项就写进 `imageFailures` 并中止，对话框保持打开——`apply` 对不存在的引用整次拒绝，写一半比没写更难收拾。图片上传已接：`detail/DetailImageManage.vue` 面板内的「上传图片」+ `utils/imageUpload.ts`（见 `docs/modules/web/upload.md`）。

- **补充说明**：第 1 步与第 3 步各有一个 `SyncHint`（`v-model:hint` → `matchHint` / `alignHint`）：匹配阶段纠的是季与条目，对齐阶段纠的是文件与官方集；两份说明都随检索偏好按范围存进 `bangumi_search` 并在下次打开时恢复——只存 `matchHint` 会让第 3 步写的对齐说明第二次进入就丢，旧行没有 `alignHint` 列时按未填写处理；第 3 步未单独填写时 `loadPreview()` 自动沿用 `matchHint` 随 `preview` 发出（避免匹配阶段的说明到对齐阶段失效），填写了 `alignHint` 则以它为准。第 1 步点页脚「重新匹配」带上说明；第 3 步点「重新对齐」（`describeSyncFooter()` 的 `realign`）重新生成预览。服务端预览每一季都交给模型分析文件与官方集的对应关系（不再等规则失败），规则只在模型失败/无有效映射时兜底；有说明时再把附加规则拼进 system。长度与次数上限来自 `shared/bangumi-hint.ts`（500 字 / 10 分钟 5 次），超限提示由服务端返回。输入区**默认收起成一行文字链接**（20px），但**本地已有保存的说明时默认展开**（`SyncHint` 在 `text` 非空时展开，手动收起后不会反复拉起）；**首次同步的说明页也要有补充说明入口**（`SyncDialog` 的 `.intro` 内绑定 `matchHint`，点「开始同步」时随 `match` 发出）。提示文案**不直接铺在标题旁**，改成标题后的问号图标（`QuestionFilled`），悬浮用 `el-tooltip` 展示；不要改成弹窗——需要边看现有结果边写。
- **同步范围是合并组**：服务端按 `mergedIds` 把成员的季一起纳入 `match` / `preview`，`apply` 按 `seasonId` 跨系列写回；前端快照用 `buildCurrentSnapshot(series, 成员季)` 装配，漏掉成员季会让它们永远判成「有变化」。确认页的季分组头优先用当前季标题（预览的 `fromTitle`），为空才用 `path`；成员季的 `path` 由服务端加上「系列名 / 季目录名」前缀，合并组另有系列 tab 或来源标签区分同名季。
- **前端不做任何推断**：不解析文件名、不猜集号、不重排。预览里的顺序由服务端给出，前端只按预览顺序把集 id 拼成 `order`。
- 可测逻辑集中在 `utils/bangumiSync.ts`（纯函数）：`orderSeasonsBySuggestion()` 稳定排序、`buildSeasonMapping()` 去重并生成 preview 入参、`diffPreview()` 逐项对比、`createSelection()` 默认勾选、`buildApplyInput()` 生成 apply 入参、`summarizeSelection()` 统计写入数量、`buildCurrentSnapshot()` 生成对比快照、`describeSelectionSummary()` 页脚汇总文案、`describeSyncFooter()` 三个步骤各自的按钮状态。组件只把状态接到这些函数上，用例在 `test/web/bangumi-sync.test.ts`。
- 默认勾选只包含「一定能写且确实有变化」的内容：空标题、空描述、无日期、无状态、无类型的字段都不勾；`diffPreview()` 判定与当前完全一致的项同样不勾并禁用勾选框，同时显示「与当前一致」。**预览缺字段不算「一致」**，否则「没解析出来」会被当成「已经同步过」。
- **单集季的重排恒为「一致」**：`diffPreview()` 的 `order` 在 `season.episodes.length < 2` 时直接返回 `true`。它表示「不需要重排」，不是「没有变化」——写反会让预览亮红字「顺序将调整」，而勾选框同时被 `length < 2` 禁用，`seasonStatText()` 的「将更新 N 处」还会比实际下发多算一项。
- `order` 必须是该季全部集的一个排列，无法按集部分勾选，因此它对应季级别的「按预览顺序重排 N 集」一个开关，只有一集时默认关闭；预览顺序与当前顺序逐位相同时禁用并提示「顺序已一致」。
- 剧集列表必须**纵向单列、每项两行**（标题、文件名各一行）。横向两列的 `1fr` 等价于 `minmax(auto, 1fr)`，会被最长不可断词撑破容器，是「列表把对话框撑宽」的真实原因。
- 系列描述**完整多行展示**，不做 JS 截断，用 `white-space: pre-wrap` 保留原文分段；多行文本不加删除线，靠「当前 / 改为」标签区分。
- `matching / previewing / applying` 期间禁止关闭：内容组件调 `dialog.unclosable()` 同时关掉右上角、Esc 与点击遮罩，「取消」「上一步」的禁用由 `describeSyncFooter()` 一并算出。否则响应会写回已卸载的视图。`match` 失败也**不**自动关闭，保留空态让用户就地重试。
- 写入成功后由入口调用 `refreshSeries()` 重新扫描装配，并用返回的新 `Series` 实例整体替换详情页的 `series.value`；不要逐字段打补丁，标题、排序、季与集都可能变化。
- `apply` 失败保留对话框与勾选状态。请求失败的提示统一由 `api.ts` 拦截器给出，组件内不重复 `ElMessage`。
- 样式写在各自的 scoped 块里（内容组件在自己的作用域内，不需要再挂到 `.el-dialog` 下）；只有 `el-select` 下拉面板这类 teleport 到 `body` 的内容保留非 scoped 块。组件主题（底色、描边、三级文字、选中态）由 `src/assets/elements/` 统一提供，见 `docs/modules/web/element-theme.md`。
- **未配置时隐藏入口**：`AiSettingsCard` / `BangumiSettingsCard` 对应服务端 `ai.configured` 与 `bangumi.configured`，详情页用 `settingsStore.syncAvailable` 控制 `v-if`。判断只做在详情页一处，不要在 `BangumiSync.vue` 内部再放第二套兜底。

## 设置页

设置页是**左侧菜单 + 嵌套路由**结构，不是单页堆卡片：

| 路由 / 名称                                  | 文件                           | 内容                                                                      |
| -------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------- |
| `/setting`（`Setting`）                      | `views/setting.vue`            | 布局：标题、左侧分组菜单、`<router-view>`；重定向到 `/setting/appearance` |
| `/setting/appearance`（`SettingAppearance`） | `views/setting/appearance.vue` | 外观：主题色板                                                            |
| `/setting/client`（`SettingClient`）         | `views/setting/client.vue`     | 安卓客户端：配对码、已配对设备、下载页                                    |
| `/setting/trash`（`SettingTrash`）           | `views/setting/trash.vue`      | 回收站：各库根 `.trash/episodes` 的占用、单个删除、按根/全部清空          |
| `/setting/player`（`SettingPlayer`）         | `views/setting/player.vue`     | 播放器：默认音量、自动连播、字幕开关                                      |
| `/setting/ai`（`SettingAi`）                 | `views/setting/ai.vue`         | AI 接口                                                                   |
| `/setting/bangumi`（`SettingBangumi`）       | `views/setting/bangumi.vue`    | Bangumi                                                                   |
| `/setting/download`（`SettingDownload`）     | `views/setting/download.vue`   | 下载源：蜜柑域名、独立代理、超时与并发                                    |

- 分组菜单由 `setting.vue` 的 `groups` 定义：**「通用」放本机偏好（外观、播放器），「外部服务」放需要凭据的第三方接口**；新增分组往 `groups` 加一项即可，模板不变。窄屏（`device.mobile`）菜单变单行横向滚动标签（隐藏分组标题与滚动条、标签项不换行）；进入页面、切换分组、可见分组变化（权限/壳环境）与菜单尺寸变化后，把 `.router-link-active` 滚到可达范围中间（两侧到头自然贴边，桌面竖排 `max <= 0` 不处理）；初始化用 `auto`，切换用 `smooth` 且 `prefers-reduced-motion` 时降为 `auto`。
- 分组内容拆到 `components/setting/`：`SettingSection`（面板外壳 + 说明 + 生效值摘要 + 操作条）、`SettingField`（字段行）、`SettingAdvanced`（进阶参数折叠）、`AppearanceCard`、`PlayerSettingsCard`、`AiSettingsCard`、`BangumiSettingsCard`、`DownloadSettingsCard`、`DownloadEngineCard`、`TrashSettingsCard`，探测文案规则在 `useProbe.ts`。页面只负责布局与路由，不要把表单写回页面模板。
- **回收站只删不恢复**（`TrashSettingsCard`）：列出各库根 `.trash/episodes` 的文件，支持逐行勾选（组头 indeterminate 全选）后批量删、行内单个删、按根清空、全部清空；删除走 `DELETE /data/library/trash?root=&names=`（**参数走查询串**，`DELETE` 的 body 服务端默认不解析）。`names` 缺省 = 清空该根，**显式空数组 = 一个都不删**；`api/library.ts` 的 `deleteLibraryTrash()` 对空数组直接返回 `{ deleted: 0, freed: 0 }` 不发请求——空数组编码进查询串就是「缺省」，会让「勾选被筛空」变成一次整根清空。不做「恢复」——把旧片源搬回季目录会让集 id 再变一次、播放进度又要重映射一次；换源提示里的「旧文件已移入回收目录」指向这个页面，别让用户去资源管理器翻隐藏目录。
- **设置页的文字按钮必须加 `el-button--panel`**：全局 `button.scss` 只给这个变体做了深色 hover，不套就走 Element 默认的 `--el-fill-color-light`（悬停变白砖）与 danger 实心块（橙红在紫色主题里很跳）。行内删除这类常驻按钮用 `opacity` 弱化，不要用 `display: none` / `opacity: 0` 藏起来——用户会以为没有单删入口。
- **换源后必须清缓存再取系列**：`Series.getSeriesDetail()` 命中缓存时直接返回**换源前**的对象（季/集 id 全是旧的），`handleReplaced` 里必须用 `useVideoStore().refreshSeries(seriesId)`；季详情页除了重取本季，也要先 `refreshSeries` 再从中取季，否则系列页头与季列表停在换源前。
- **左基线统一**：标题、说明、摘要、字段标签都从面板内边距起排。面板头部不放图标块——图标会把标题整体右移，与下面的字段列形成两条竖线。`SettingField` 的标签列固定 116px，说明文字落在控件下方而不是标签列里。
- **文字样式必须显式声明 `line-height`**：`line-height: normal` 的行盒高度由实际命中的字体决定，纯拉丁文案（`User-Agent`）比中文文案的行盒矮约 3px，多列并排时同一行的文字就会错开基线。设置模块统一走 `scss/mixin/text.scss` 的 `text($size, $line-height, $color)`，字号与行高成对给出，不要手写 `font-size` 后漏掉行高；颜色仍由调用方传表达式（固定色如成功绿不能少）。
- `SettingSection` 的可用状态用 `stateLabel` / `stateOk` 两个 prop，不用布尔 props 控制显隐：Vue 会把未传的 `Boolean` 转成 `false`，外观、播放器这类没有可用性概念的分组会平白多出一个「未配置」标签。
- `SettingAdvanced` 用原生 `button` + `el-collapse-transition`，不用 `el-collapse`：后者在深色面板上是一条通栏横线，没有 hover 反馈、箭头也不转。箭头在标题右侧，展开时旋转 90°，状态用 `useVueStatusRef('open')`。
- 数据层：`api/settings.ts`（`GET/PUT /data/settings`、`ai` / `bangumi` / `download` 三个 probe）与 `stores/settings.ts`（`view` / `syncAvailable` / `ensure()` / `save()`）。详情页首次进入调用 `ensure()`，并发请求共用同一个 Promise；加载中状态用 `useVueStatusRef`，store 不再维护重复的布尔值。
- **密钥永不回填明文**：视图只有 `hasApiKey` 与 `apiKeyMasked`，UI 提供「替换 / 清除」两个显式动作，输入框只在替换态出现；补丁构造在 `utils/settings.ts`（`buildAiPatch` / `buildBangumiPatch` / `buildDownloadPatch`），只提交实际变化的字段，空值的「替换」不提交，避免误清空。
- **输入框只有一套配色**：`assets/elements/input.scss` 把 `.el-input` 统一改成「`rgba(0,0,0,.24)` 底 + `rgba(255,255,255,.12)` 内描边 + 6px 圆角、实值纯白、占位 34% 白」（`el-select` 同款，只是多一个箭头）。圆角写在 `--el-input-border-radius` 上，不要直接给 `.el-input__wrapper` 写 `border-radius`——顶栏搜索框用这个变量做胶囊，写死会把胶囊抹平。**不要再给局部覆盖 `--el-input-bg-color`**：那正是「输入框看着像下拉框」的根源。**禁用态是另一组变量**（`.el-select__wrapper.is-disabled` 用 `--el-fill-color-light` / `--el-select-disabled-border` / `--el-select-disabled-color`，textarea 用 `--el-disabled-*`），不覆盖就回落亮色默认值——`:disabled="loading"` 的控件在页面刚切换过来时会闪一下白底。**`type="textarea"` 的根 class 是 `.el-textarea`，不是 `.el-input`**（实测 `el-textarea el-input--panel`）：它的配色必须挂在 `body .el-textarea` 下，写在 `.el-input { .el-textarea__inner { … } }` 里一条都命中不了——同步面板的「补充说明」曾因此一直是 Element 默认的浅紫底，看着像没套全局样式。
- 变体类只做尺寸/结构差异：`el-input--panel`（高度 36px）、`el-input-number--panel`（116px 定宽、`align="left"`、按钮透明底 + 细分隔线）、`el-slider--panel`。
- 数字框必须用组件自带的 `align="left"`：Element 的 `.el-input-number.is-center .el-input__inner` 特异性高于普通类选择器，只在 CSS 里写 `text-align` 会被压掉。
- 外观分组读 `config/theme.ts` 的 `THEME_OPTIONS` 渲染色板，`color` 必须与 `scss/mixin/themes.scss` 的 `$themes` 一致（`test/web/theme-storage.test.ts` 会比对两处并校验亮度）；主题持久化在 `utils/themeStorage.ts`，用同步 `localStorage`（异步存储会让首帧闪一下默认配色），读取时用 `parseTheme` 校验枚举值。`stores/theme.ts` 清 class 必须遍历枚举**值**，`for..in` 拿到的是字符串枚举的键。
- **主题基色决定整页亮度**：页面背景是「黑 + 基色」的渐变（`themes.scss` 里 `color.mix(#000, $color, 5%…50%)`），基色亮度上去了整页就是一块发光的糖果色。四个非紫主题的基色亮度要压到星夜紫 `#7b61ff` 的 ±15% 以内（WCAG 相对亮度 ≈ 0.19–0.22），变暗靠降明度/饱和度而不是往基色里兑灰，否则色相会发脏。
- **配对码过期就变回默认态**（`components/setting/ClientSettingsCard.vue`）：`activeCode` 只在 `expiresAt > now` 时成立，倒计时每秒 tick 到期即清空 `code` / `expiresAt`，界面回到 `------` + 「未生成」，按钮文案从「重新生成」变回「生成配对码」。旧码在服务端已作废，留在页面上只会让人拿去配对再失败；也不要自动续一个——生成必须由用户点按钮显式触发。`loadCode()` 拿到已过期的返回值同样按未生成处理。
- **已配对设备是列表，不是计数**：`GET /pair/devices` 给每台的设备名、平台、配对时间、最近来源地址，`DELETE /pair/devices/:id` 单台撤销（二次确认，撤销后那台立刻要重新配对）。接口只给本机，非本机会 403，列表留空即可、不弹错。设备名来自客户端上报（浏览器走 `describeBrowser()`，安卓壳上报 `Build.MODEL`），**升级前配对的设备没有这一项，要显示「未知设备」而不是空白**。展示字段一律单行省略 + 完整值放 `title`，机型名与 IPv6 都能很长。
- 播放器偏好直接读写 `stores/player.ts`（`setVolume` / `setIsAutoPlay` / `setIsSubtitleTrack`），不另建状态：设置页与播放器共享同一份值，改动即时生效并写入本机存储。

## 播放器现有架构

播放器采用“状态分层 + 命令入口 + 平台适配”的结构：`stores/player.ts` 保存共享状态，`player/commands.ts` 统一跨组件动作，`player/platform/` 隔离浏览器 API，`video/components/VideoCore.vue` 负责整体编排，`VideoPlayer.vue` 负责媒体实例，`VideoController.vue` 组合控制器，其他 `Video*.vue` 组件负责单一交互区域。组件之间不互相持有 ref 调用方法：需要跨组件的能力注册到命令层，需要上抛的状态只用 emit。

### 状态与组件职责

- `usePlayerStore()` 是播放状态的唯一共享入口，维护当前视频与剧集信息、播放/加载状态、当前时间、总时长、缓冲范围、音量、倍速、字幕、全屏、控制器显隐及自动连播设置。
- `VideoCore.vue` 连接播放器和控制器，处理全屏、遮罩点击、控制器活动状态、音量快捷键提示及时间轴预览图，不直接处理媒体 packet 或 hls.js 事件。
  遮罩点击按指针能力分叉：鼠标是「单击播放/暂停、双击全屏」，触屏是「单击切控制栏、双击播放/暂停」（单击延迟 300ms 等双击判定）。触屏的 `useVideoControllerActivity` 不订阅 mouse 系列事件——触摸会派发模拟 mouse，否则控制栏在 click 之前就被激活，「点一下唤出」会变成「点一下收起」。全屏变化、页面切后台、屏幕常亮都经 `player/platform/` 订阅与申请，组件内不出现 `document` / `navigator` 调用。遮罩手势（`useVideoMaskGesture`）横滑锁定时先唤出控制栏并 `hold`，松手才 `seek()` 一次；纵向音量按 32px 一格累计（`resolveVolumeSteps`），不是抬手算总位移。
  **控制栏收起时整块遮罩的光标一起隐藏**：`.video-mask:not(.is-controller-active) :deep(*) { cursor: none !important }`。只给遮罩本身写 `cursor: none` 不够——顶部标题与底部控制栏虽然透明，仍占着位置，它们自己的 `cursor: default`（按钮、滑块是 `pointer`）会盖过遮罩，鼠标停在刚才操作过的那片区域时指针会一直留在画面上。鼠标一动就会重新唤出控制栏，那时选择器不命中，指针自然恢复。
  触屏的进度提示统一由 `VideoSeekPreview.vue` 渲染在屏幕正中（时间 + 预览图），只在非窄屏时挂载；竖屏小窗口（`useMobileWidth()`）不挂——窗口只有两百多像素高，一盖就没画面了。挂载条件**不按 `isTouch` 判**：遮罩手势只认触摸事件，带触屏的笔记本（`hover` 可用）用手指拖动同样会写 `seekPreviewTime`，按 `isTouch` 判会把这些设备的手势提示丢掉；纯鼠标环境永远不会写入该值，不会多显示任何东西。
- `VideoPlayer.vue` 拥有 `<video>` 与主 Hls 实例，负责视频源切换、播放状态同步、媒体事件、缓冲区同步、字幕轨道、截图、结束检测和预览图公开接口。
- `VideoController.vue` 只组合各控制组件并转发事件。共享状态通过 `playerStore` 读取，必须由父层完成的行为通过 emits 或显式暴露的方法连接。
  图标尺寸规则只能写成 `.video-menus :deep(.el-icon)`：选集/字幕的 popover 通过 `:append-to` 挂在控制器里的 `.tooltip-container`，容器级选择器会连弹层里的图标一起命中，El Collapse 的展开箭头会被撑到 24px 并带上 `scale(1.1)`。
- 控制栏密度只看宽度（`utils/device.ts` 的 `useMobileWidth()`）：窄屏只保留上一集、播放、下一集、全屏，标题区整个不渲染；宽屏恢复完整工具栏与标题。安卓进入全屏会转横屏，宽度超过断点即恢复，**不要**再叠 `!isFullScreen` 之类的第二层判断——那会为竖屏全屏这种不存在的形态分叉出第三套规则。选集只在非窄屏提供，触屏全屏时从右侧抽屉弹出。纵向留白另有一条 `device.coarse-pointer` 规则（`padding-top: 0.25rem`、菜单上下 6px）：横屏全屏宽度超过断点、拿不到窄屏那套收紧值，而手机上这条留白正好压在画面上。
- `VideoTimeline.vue` 负责进度、缓冲范围、hover 时间、拖拽 seek、tooltip 定位和预览图展示；位置优先读 `playerStore.seekPreviewTime`（遮罩横滑手势与触屏拖拽滑块都会写入，松手清空），退回真实的 `currentTime`——手势拖动不写 `currentTime`，否则 `<video>` 会逐帧 seek、服务端跟着转封装；触屏上控制栏在场时滑块常驻（`persistentBar`），因为 hover 永远等不到。它不负责生成预览图。轨道可视高度固定为 4px（展开态 8px）；触屏另收一档（`--progress-height: 2px`、`--bar-height: 10px`，展开后 4px 轨道 + 5px 滑块），因为手指没有 hover 那一瞬间的参照，8px 在手机上显得笨重。鼠标命中区由根节点的透明 `::before` 向上扩展到 24px，命中区挂在根节点而不是会 `scaleY` 的 `.track` 上，避免 hover 后离开距离翻倍；鼠标进入、移动、点击和拖拽事件统一挂在根节点，`web/src/video/timeline.ts` 的 `getTimelineRatio()` 负责横坐标到 0..1 的换算与边界收敛。
  **触屏没有单独一套滑块样式**：`bar-persistent` 与 `:hover`/`.in-track` 共用同一个展开态（轨道 `scaleY(2)`、滑块 `bar-active + bar-hover`），不要为「手机会常驻」再写一份更素的样式。触屏上 `el-tooltip` 整个不显示（`tooltipVisible` 为 false），预览图请求也不在时间轴里发生（`previewAvailable` 已排除触屏），全部交给中间的 `VideoSeekPreview`。
- `VideoEpisodes.vue` 负责剧集面板的**容器**：桌面与窄屏用 popover，触屏全屏用右侧 `el-drawer`（列表本体在 `EpisodeList.vue`，两种容器共用）。触发器必须沿用 `common.scss` 的 `video-controller-reference`（`.episodes-title`）：抽屉版本用 `<button>` 时必须靠这个 mixin 抹掉 UA 底色/边框/字体，不要换成 Element Plus 按钮，也不要为抽屉单独调样式——它和旁边的「字幕」「倍速」必须是同一套文字入口。列表来自详情页 provide 的 `PLAYER_PLAYLIST`（扁平播放顺序），不直接读取 `Series` 领域对象。抽屉必须挂到全屏元素（`playerPlatform.fullscreen.getElement()`）之下——全屏时浏览器只渲染该元素的子树，挂 `body` 会看不见；`el-collapse` 的深色变量要写在 `.el-collapse` 自己身上并经 `:deep()`，写在容器上会被 Element Plus 的默认值覆盖（表现为集列表白底）。`VideoSubtitle.vue` 负责选择字幕；`VideoVolume.vue`、`VideoTime.vue`、`VideoTitle.vue` 分别负责音量、时间和标题/系统信息展示。`VideoVolume.vue` 的展开式滑条只为鼠标设计：触屏（`useCoarsePointer()`）只渲染图标，点击在「静音 / 恢复」之间切换，音量调整一律走遮罩上下滑，不要再给触屏补一套滑条。

### Player Store 功能

> 模块边界、生命周期、播放列表数据流与尚未抽象的平台适配见 [player-architecture.md](../docs/modules/web/player-architecture.md)。

`src/stores/player.ts` 定义组合式 Pinia store `usePlayerStore()`。它只持有共享状态与状态级方法，不持有 DOM video 元素或 Hls 实例；跨组件的动作在 `player/commands.ts`，媒体对象仍由 `VideoPlayer.vue` 管理。返回值按功能分组（生命周期、偏好、媒体身份、最近观看、播放状态、字幕、控制器 UI、媒体能力），同一属性的读取与写入必须相邻。

状态实现按生命周期拆在 `src/player/`，`stores/player.ts` 只负责组装和 `setVideo()` / `reset()` 的时序：

| 模块                           | 内容                                              | 生命周期                     |
| ------------------------------ | ------------------------------------------------- | ---------------------------- |
| `player/state/capabilities.ts` | `readPlayerCapabilities()`、`supportsNativeHls()` | 进程级，store 创建时探测一次 |
| `player/state/preferences.ts`  | 音量、倍速、自动连播、字幕开关                    | 应用级，跨路由共享并持久化   |
| `player/state/session.ts`      | 媒体身份、标题、路径、最近观看记录                | 一次播放会话                 |
| `player/state/playback.ts`     | 播放意图、当前时间、时长、缓冲、加载、预览图可用  | 单个媒体源                   |
| `player/state/subtitles.ts`    | 字幕轨道列表、可用状态、季级选中项                | 当前媒体源/季                |
| `player/state/ui.ts`           | 控制器显隐、音量拖拽、全屏标记                    | 一次播放器实例               |
| `player/playlist.ts`           | 扁平播放列表、分组、前后集判断                    | 详情页传入，纯函数           |
| `player/commands.ts`           | 换集、自动连播、seekBy、截图、全屏                | 组件调用，不持有实例         |
| `player/platform/`             | 全屏、剪贴板、页面可见性与屏幕常亮                | 进程级                       |
| `native/bridge.ts`             | 壳能力探测与调用（截图、常亮、SQLite）            | 进程级                       |

对外仍只暴露 `usePlayerStore()`，字段与方法签名保持兼容；新增状态先判断属于哪一层，不要再堆回 `stores/player.ts`。`setVideo()` 必须先写媒体身份，再读字幕轨道与最近观看记录，最后重置播放状态；异步恢复进度的版本号校验不能省略。

播放器内选集读取详情页 provide 的 `PLAYER_PLAYLIST`（`createPlaylist()` 的扁平结果），由 `VideoEpisodes.vue` 分组渲染。`VideoCore` 把列表绑定到 `player/commands.ts`，前后集判断由命令层按当前集派生（`canPrev` / `canNext`），不要在 store 里再存一份镜像，也不要在 computed 求值期间写 store。

#### 状态分组

| 分组      | 状态                                                                             | 作用                                       |
| --------- | -------------------------------------------------------------------------------- | ------------------------------------------ |
| 媒体身份  | `seriesId`、`seasonId`、`episodeId`、对应 title、`episodeKind`、`videoPath`      | 标识当前播放资源并驱动视频源切换           |
| 播放进度  | `isPlaying`、`currentTime`、`duration`、`buffer`、`isLoading`                    | 同步播放意图、媒体时间、缓冲区间与加载状态 |
| 播放设置  | `volume`、`playbackRate`、`isAutoPlay`                                           | 控制音量、倍速和播放结束后的自动连播       |
| 字幕      | `isSubtitleTrack`、`isSubtitleTrackUseable`、`subtitleTracks`、`subtitleTrackId` | 保存字幕偏好、可用状态、轨道列表与当前选择 |
| 控制器 UI | `isControllerActive`、`isVolumeDragging`、`isFullScreen`                         | 协调遮罩显隐、音量拖动和全屏组件状态       |
| 最近访问  | `lastSeriesId`、`lastSeasonId`、`lastEpisodeId`                                  | 支持详情页恢复最近浏览位置                 |
| 播放能力  | `isSupportedHls`、`isSupportedNative`                                            | 分别表示 hls.js/MSE 和浏览器原生 HLS 能力  |

播放能力在 store 创建时通过 `player/state/capabilities.ts` 的 `readPlayerCapabilities()` 探测一次：`isHlsSupported()` 判断 hls.js 路径，临时 video 元素的 `canPlayType('application/vnd.apple.mpegurl')` 判断原生 HLS 路径。组件只读取这两个结果，不应重复维护另一份能力状态；非浏览器环境返回不支持且不抛错。

#### 初始化与持久化

`src/main.ts` 在应用挂载前 `await usePlayerStore().initialize()`。初始化会恢复音量、自动连播开关、字幕开关和最近 series ID；读取失败或无记录时使用 `constants.ts` 中的默认值。

播放器状态模块通过 `VideoInfoStorage` 保存两类数据：

- 全局设置：音量、自动连播、字幕开关、最近 series，写入 settings 表，`persistent` 不参与容量淘汰。
- 播放数据：series/season/episode 三张状态表分别保存最近观看、季字幕选择和集进度；`updatedAt` 只用于 localStorage 容量淘汰，不代表过期时间，底层写入按表合并高频更新。

### 本地存储与数据表

浏览器本地数据统一从 `@/storage` 读写，不要在业务代码里直接访问 `localStorage`。`localStorage` 只是存储层的**兜底引擎**：IndexedDB 不支持或打开失败时由 `engines/local-storage.ts` 接管，业务代码不感知，也不直接读写它的键。

唯一的同步读取例外：

- `utils/themeStorage.ts`：主题首帧要同步读取，异步存储会让页面先闪一下默认配色；只允许在该模块内读写，键也由它自己维护。

新增例外必须同时改这一条，只写代码不写例外就会和这里的规则打架。

- `storage/schema.ts` 定义表结构（settings / series_state / season_state / episode_state / collect_state / history_state / bangumi_search），`storage/schema-parser.ts` 校验主键、索引并生成 SQLite DDL；字段变更先改 schema。检索偏好单独一张 `bangumi_search`：主键是 `kind:id`，系列页与季页各一行，`persistent` 不参与淘汰。
- 引擎实现集中在 `storage/engines/`：`NativeSqliteStorageEngine` 在壳内（存在 `window.__APP_NATIVE__`）优先使用，`IndexedDbStorageEngine` 是浏览器的默认方案，`LocalStorageStorageEngine` 是 IndexedDB 不支持或打开失败时的兜底。引擎都继承 `storage/engine.ts` 的 `StorageEngine` 抽象类。
- `StorageDatabase` 按 schema 创建表门面；`StorageTable` 负责内存缓存与 `flushDelay` 合并写入，`set` / `setMany` / `delete` 返回是否成功，不向调用方抛异常。
- localStorage 引擎不设置过期时间：写入后按所有受管键的字符数判断容量，超过预算时按 `updatedAt` 淘汰最久行；settings 表标记 `persistent`，永不参与淘汰。
- 旧版 `videoInfo` 嵌套树与全局信封没有保留价值：`storage/reset.ts` 在数据库首次创建时删除旧键并写标记，不读取、不迁移；主题键必须保留。
- 壳内 SQLite 走 `engines/native-sqlite.ts`：建表语句直接复用 `schema-parser` 的产物，读写只拼 SQL 与参数，跨桥调用收在 `NativeSqliteStorageEngine` 内部；写语句用 `INSERT OR REPLACE`（Android 内置 SQLite 在 API 30 以下没有 UPSERT），因此每次都写全列。
- 原生桥的入口是 `src/native/bridge.ts`：`getNativeBridge()` 在浏览器里返回 null，`callNative()` 把桥返回的 JSON 字符串解析成对象、失败一律返回 null。桥方法必须扁平声明（`dbExec` 而不是 `database.exec`），`addJavascriptInterface` 只暴露带注解的方法。
- 状态栏底色跟随主题：`src/native/systemBars.ts` 在 `app.mount()` 之后把它推给壳，并 watch 主题变化重推。颜色来自样式里的 `--statusbar-bg`（每个配色由 `themes.scss` 算好，取页面顶部渐变的中间值）。**必须转换格式**：`getComputedStyle` 读自定义属性返回的是声明原文，dart-sass 现在输出 `rgb(43.4% 34.2% 90%)` 这种百分比写法，而原生 `Color.parseColor` 只认十六进制，`parseCssColor()` 负责转换；解析不了就跳过推送，不要退回默认值。
- `setStorageDatabase()` 仍然保留，用于测试与将来的 Electron；正常运行不依赖它，引擎选择在 `createDefaultDatabase()` 里按能力决定。

> 表结构、引擎选择、容量淘汰与旧数据重置的细节见 [storage.md](../docs/modules/web/storage.md)。

持久化调用多数采用 fire-and-forget，UI 状态先同步更新，存储失败不应阻塞播放。新增持久化字段时必须选择正确的全局、series、season 或 episode 层级，不要把不同视频的状态写入同一个无作用域 key。

#### 设置与切换视频

`setVideo(data: VideoPlayData)` 是切换播放资源的统一入口，调用顺序和边界如下：

1. 递增 `videoRequestVersion`，写入 series、season、episode 的 ID/title、`episodeKind` 与 `videoPath`。
2. 标记字幕轨道可用，并按当前 series/season 读取之前选择的字幕轨道；没有记录时使用 `-1`。
3. 更新最近 series、season、episode 状态和对应持久化记录。
4. 暂停播放并把 duration 归零；调用方在播放器展示完成后再显式 `play()`。
5. `data.currentTime` 是有效非负数时直接 seek；未提供时读取当前 episode 保存的进度。

`episodeKind` 供播放器标题区的集类型标记（`VideoTitle.vue`）与详情页标注使用，跟着 `VideoPlayData` 走：`createPlaylist()` 从 `episode.kind` 映射进 `PlaylistEntry`，切集 / 连播时不会丢。缺省按 `main` 处理；标题区按 `episodeKindLabel()` 显示特别篇 / OVA / OAD / 自定义文案，正片不显示标记。

异步恢复 episode 进度后必须核对 `videoRequestVersion`，避免较早一次 `setVideo()` 的进度覆盖较新的切换结果。恢复记录只有在类型为有限非负数时才使用；无效记录会删除并回到 0。

`setSeriesId()`、`setSeasonId()` 更新当前 ID、对应最近访问状态并写入全局记录。`getLastSeasonId()`、`getLastEpisodeId()` 使用当前 store 中的 series/season/episode 标识创建 `VideoInfoStorage`，从 series 层读取对应记录。切换剧集必须继续通过 `setVideo()`，不能只改 `videoPath` 或单独写几个 ID。

#### 播放、进度与缓冲

- `play()`、`pause()`、`togglePlay()` 只表达播放意图并更新 `isPlaying`；真正调用 `HTMLVideoElement.play()/pause()` 的职责属于 `VideoPlayer.vue`。
- `seek(time)` 立即更新 `currentTime`。当前 series/season/episode 完整时，同时保存 episode 进度；如果已知有效 duration 且 time 到达或超过结尾，则删除进度记录。
- `clearSeekStorage()` 显式删除当前 episode 的进度，播放自然结束时由 `VideoPlayer` 调用。
- `setDuration()` 记录媒体 duration。`setBuffer(start, end)` 只接受有限数值且 `end > start` 的区间并追加到数组；它不排序、不合并区间。`resetBuffer()` 负责整体清空，通常在新 source、媒体 emptied 或重新读取 `video.buffered` 前调用。
- `setLoading()` 只更新加载状态；何时进入或退出加载由 `VideoPlayer` 的 source 和媒体事件决定。

#### 播放设置与字幕

- `setVolume()` 将有限数值限制在 `0..100`，无效值回退到默认音量，并发起持久化写入。
- `togglePlaybackRate()` 按 `PLAYBACK_RATES` 当前顺序循环，现有值为 `1 -> 2 -> 4 -> 1`；倍速当前只在会话内保存。
- `setIsAutoPlay()` 和 `setIsSubtitleTrack()` 更新全局用户偏好并持久化。
- `setSeasonSubtitleTrack(track)` 仅在 series 和 season ID 有效时更新 `subtitleTrackId`，并把选择保存到 season 层；`getSeasonSubtitleTrack()` 读取同一层级。
- `setSubtitleTracks()` 替换轨道列表并将 `isSubtitleTrackUseable` 设为 true。`resetSubtitleTrackUseable()` 只关闭可用标记，不负责清空轨道数组。

#### 控制器状态与重置

`triggerControllerActive()` 立即显示控制器，并重新安排 2 秒后的隐藏任务。`triggerControllerInactive(true)` 会取消已有定时器并立即隐藏；不传 `true` 时重新设置延迟隐藏。`clearControllerActiveTimeout(active)` 取消隐藏任务并把显隐状态固定为传入值，用于 hover 或拖拽期间保持控制器可见。`setIsVolumeDragging()` 和 `setIsFullScreen()` 分别由拖拽管理 hook 与 `fullscreenchange` 事件同步。

`reset()` 用于退出或销毁当前播放器：它暂停播放，清空当前 series/season/episode 的 ID 和标题、`videoPath`、当前时间、duration、buffer、字幕轨道列表及可用状态，取消控制器定时器并隐藏控制器，同时把 loading 恢复为 true。默认（退出详情）会清空 `lastSeasonId` 和 `lastEpisodeId`；`reset(true)` 销毁媒体层时保留这两个「最近观看」记录，因为关闭播放器后详情页仍要用它标注集位置。

`reset()` 当前保留全局/会话偏好和能力状态，包括 `volume`、`playbackRate`、`isAutoPlay`、`isSubtitleTrack`、`lastSeriesId`、`isSupportedHls` 和 `isSupportedNative`。它也不会直接改写 `subtitleTrackId`、`isVolumeDragging`、`isFullScreen`，这些状态分别配合字幕可用标记、拖拽管理 hook 和浏览器 `fullscreenchange` 事件使用。修改重置逻辑前必须区分“当前媒体状态”和“用户偏好”，不得因关闭一次播放器而清除持久设置。

### VideoCore 结构与交互

`VideoCore.vue` 的根节点 `.video-core` 内有两个绝对定位层：

1. `.video-player` 是底层媒体层，只承载 `VideoPlayer`。
2. `.video-mask` 是上层交互层，包含顶部 `VideoTitle`、底部 `VideoController`、右上角关闭按钮、居中播放状态图标和音量快捷键提示。

`VideoCore` 通过 `useTemplateRef()` 只持有自己模板里的根容器、遮罩、控制器容器和关闭按钮，不再持有播放器/控制器组件实例。它把根节点注册为命令层的全屏目标、把 `PLAYER_PLAYLIST` 绑定到命令层，并在卸载时一并解绑；自动连播、截图、全屏都由 `VideoPlayer` 与控制器直接调用命令层完成。

遮罩单击会延迟 200ms 切换播放状态，用于等待是否发生双击；双击会取消待执行的单击并切换全屏。关闭播放器前先退出全屏，再向父组件发出 `close`。调整这段逻辑时必须保留单击/双击互斥，避免一次双击同时触发播放切换。

`useVideoMaskGesture.ts` 管理遮罩层的滚轮与单指拖动手势，并把事件处理器交给 `VideoCore` 直接绑定到 `.video-mask`。按位移较大的方向锁定轴线：横向拖动是进度拖动，整屏宽度对应整段时长，拖动过程只把目标时间写进 `playerStore.seekPreviewTime`（屏幕中间的 `VideoSeekPreview` 与进度条共用这一份），松手才提交一次 `seek()`；纵向超过阈值按落点半屏分流——左半屏亮度、右半屏音量（`onVerticalStep(side, ...)`，落点在按下时就定死，中途换边不串台）。亮度只有原生壳能改（`player/platform/brightness.ts` 走桥，浏览器里 `supported()` 为 false，左半屏退回音量），一格 5%；改过亮度后播放器卸载时用 `apply(-1)` 交还系统。未超过轴向阈值（8px）时不拦截，仍按单击处理，因此单击切播放、双击切全屏都不受影响。拖动中不得逐帧 `seek()`：每次跳转都会让 hls 去取新分片，服务端会跟着不停转封装。事件目标位于 `VideoController` 内时必须跳过，避免控制栏操作改变音量或进度。滑动位移与方向判定放在 `video/gesture.ts`（纯函数），按键与换算可单独测试。

`useVideoControllerActivity.ts` 集中管理控制器显隐：鼠标进入或移动时激活控制器，离开播放器时立即隐藏；鼠标位于控制器或关闭按钮等 persistent target 内时保持显示。它通过 `[data-volume-slider]` 和 `[data-timeline-slider]` 识别拖拽，在全局 `pointerup`、`pointercancel`、窗口失焦及作用域销毁时结束拖拽，防止控制器在拖动过程中隐藏。

### VideoPlayer 媒体层

`VideoPlayer.vue` 只渲染一个 `<video>` 和加载遮罩，媒体源交给 `player/transport/html5.ts`：传输层创建并持有 Hls 实例（前向缓冲、缓冲字节、WebVTT、I-frame 缓存都在那里配置），按能力选择 hls.js 或原生 HLS，二者都不支持时 `createMediaTransport()` 返回 null，组件提示不支持。`<video>` 元素与 store 的同步仍留在组件，替换传输层不会改动播放状态机。

`hls.js` 只能在详情页链路引入。`stores/player.ts` 被应用入口引用，其中的 HLS 能力探测必须用 `@/utils/hls-support`（复刻 `Hls.isSupported()` 的判定），禁止在 store、入口或通用工具里 `import Hls from 'hls.js'`，否则近 600KB 的播放器库会进入首屏产物。细节见 [docs/modules/web/first-load.md](../docs/modules/web/first-load.md)。

视频源由 `playerStore.videoPath` 驱动。每次切换 source 都会递增 `sourceVersion` 并调用 `transport.invalidate()`，让上一源的在途回调立即失效；`transport/` 内部的 `createSourceTracker()` 负责同一件事（版本 + 地址双重过滤），fatal error、`MANIFEST_LOADED`、字幕轨道更新都必须先通过 `isCurrent()`。异步等待 `initialized` 之后还要再核对一次 `sourceVersion`，旧视频的回调不得修改新视频状态。

切源只走 `transport.load()` / `clear()`；`load()` 返回 false 表示地址无法解析，组件负责关闭加载态。字幕通过 `applySubtitleTrack()` 应用，原生路径用 `readNativeSubtitleTracks()` 读取轨道；截图调用 `transport.shot()`，提示文案由组件决定。

播放状态采用双向同步：store 的 `currentTime`、`isPlaying`、`volume`、`playbackRate`、字幕选择写入 video/Hls；video 的 `timeupdate`、`play`、`pause`、加载和错误事件写回 store。`isSyncingCurrentTime` 防止 currentTime 双向监听递归，`playRequestVersion` 防止过期的异步 `play()` 结果覆盖最新状态。

媒体 metadata 就绪前的 seek 暂存在 `pendingCurrentTime`，读取 duration 后再应用。缓冲范围从 `video.buffered` 读取，并使用单个 `requestAnimationFrame` 合并频繁同步。播放结束使用 0.25 秒阈值并通过 `endHandled` 去重；仅在自动连播开启时向上发出 `autoNext`。

`VideoPlayer` 不再 `defineExpose()`：挂载时通过 `registerPlayerDriver({ shot, getPreviewImage })` 把媒体能力注册到命令层，卸载时注销，避免父组件持有实例引用。新增媒体能力先扩展 `PlayerDriver` 接口，注册与注销必须成对出现；媒体源相关能力优先加在 `MediaTransport` 上。

### 控制器结构

`VideoController.vue` 顶部是 `VideoTimeline`，下方 `.video-menus` 分为左右两个 `VideoControllerSpace`：

- 左侧依次为上一集、播放/暂停、下一集、回到开头、当前时间/总时长和音量。
- 右侧依次为剧集选择、字幕选择、自动连播、倍速、截图和全屏。

窄屏（`max-width: $mobile-width`，即竖屏手机）只保留高频控件：左侧去掉回到开头与音量，右侧去掉连播开关与截图，`VideoControllerSpace` 的间距从 20 收到 4，图标与按钮内边距同步收紧。筛选用 `v-if` 而不是 CSS 隐藏——`VideoControllerSpace` 会把每个子项包进 `el-tooltip`，隐藏子项只会留下空壳，间距仍然占位。横屏全屏（宽度大于断点）维持完整控件，但触屏另有一条 `device.coarse-pointer` 的纵向收紧规则（`.video-controller-container` 上留白 0.25rem、`.video-menus` 上下 6px），否则手机上会多出一条压在画面上的空白。

文字型入口（选集、字幕）共用 `video/common.scss` 的 `video-controller-reference` mixin：`appearance: none` + 透明底 + 无边框 + `font: inherit`。触屏全屏的选集触发器是 `<button>`，不写这套重置就会露出浏览器默认的浅色方块，与旁边图标按钮完全不是一套视觉。抽屉本身用 `v-model` 打开，触发器必须保持原样式，不要为了抽屉另做一套按钮。

触屏上点按钮不会让控制栏续命：`useVideoControllerActivity` 在 `touch` 分支里用**捕获阶段**监听控制器上的 `click` 重新拉起计时（按钮普遍带 `@click.stop`，冒泡到不了容器），隐藏延迟也从 2s 放宽到 3.5s（`VideoCore` 传 `controllerHideDelay`）。
时间轴拖拽状态通过 `dragging` 事件同步到 `isTimelineDragging`，拖拽期间禁用两侧区域的 tooltip 和相关 popover，避免拖动与浮层争抢交互。控制器底部保留独立的 `.tooltip-container`，全屏时 tooltip/popover 仍应挂载在播放器内部，而不是逃逸到 `body`。按钮文案（含快捷键提示、音量、倍速、连播状态）统一写成 `computed`，模板只绑定结果，不拼字符串、不做条件判断。

`VideoControllerSpace.vue` 读取默认 slot，过滤注释节点，并按子节点的 `data-tooltip`、`data-placement`、`data-disabled` 包装 Element Plus tooltip。进入或退出全屏后，`VideoController` 会调用左右区域暴露的 `updatePoppers()` 重新计算浮层位置。

上一集、下一集、回到开头、截图、全屏按钮都调用 `player/commands.ts`，禁止再通过 ref 调 `VideoEpisodes` 的方法；`canPrev` / `canNext` 直接来自命令层，避免再维护 `canPlayNextEpisode` 之类的镜像状态。

### 时间轴实现

时间轴由缓冲层 `.buffer`、已播放层 `.runway`、拖拽手柄 `.bar`、鼠标指针 `.pointer` 和虚拟定位 tooltip 组成。`playerStore.buffer` 的每个时间区间会转换为百分比区间；当前播放时间转换为 `runwayRatio`。所有比例都必须在 `[0, 1]` 范围内，并在 duration 无效时回退到 0。

tooltip 使用实现 `Measurable` 的 `virtualTrigger`，位置来源于鼠标和 track 的几何信息。`requestAnimationFrame` 合并 `updatePopper()`，避免每次 `mousemove` 都触发布局更新；组件销毁时必须取消尚未执行的 frame。

鼠标进入/离开 track 分别使用 100ms 防抖，降低边缘抖动。hover 或拖拽时根据 `clientX` 与 track 宽度计算目标时间，更新 tooltip、指针位置并发出 `hoverTime`；真正离开且不再拖拽时发出 `hoverEnd`。

点击轨道或拖动手柄都会调用时间轴公开的 `seek(time)`。seek 期间先暂停播放、更新本地 `currentTime`，并暂时停止从 store 覆盖本地进度；最后一次操作稳定 500ms 后才写入 `playerStore.seek()`，在下一个 tick 恢复播放和 store 同步。全局 `pointermove`、`pointerup`、`pointercancel` 和窗口失焦保证指针移出 track 后仍能正确结束拖拽。

修改时间轴时必须保持 hover 预览与实际 seek 分离：移动鼠标只能发出预览时间，只有轨道点击或手柄拖拽可以改变播放进度。缓冲范围、已播放进度、hover 时间和预览图分片范围使用同一媒体秒时间轴，但承担不同状态职责。

### 快捷键方案

快捷键分为动作、按键映射和组件处理三层：

1. `keyboard/action.ts` 的 `KeyboardAction` 定义语义动作，并用 `bindingMap` 保存每个动作当前注册的处理函数；`useKeyboardAction()` 在组件卸载时自动解除该动作。
2. `keyboard/config.ts` 的 `KeyboardConfig` 只维护物理 `KeyboardEvent.code` 到语义动作的映射。
3. `keyboard/trigger.ts` 把配置预编译为 code map。按键命中且动作已注册时才阻止默认行为和冒泡，然后调用处理函数。

`keyboard/info.ts` 负责把常见 `KeyboardEvent.code`（同时兼容 `KeyboardEvent.key`）转换为面向用户的按键文本，并通过 `$key` 模板生成快捷键文案；未知按键保留原值。

`VideoCore.vue` 是唯一的全局 `window.keydown` 入口，`video/hooks/usePlayerKeyboard.ts` 是唯一的动作注册点。事件目标为输入框、编辑器等可编辑元素时必须通过 `isEditingElement()` 跳过，避免播放器快捷键干扰文字输入。

当前物理按键映射：

| 动作            | 按键      | 动作       | 按键       |
| --------------- | --------- | ---------- | ---------- |
| 播放/暂停       | `Space`   | 上一集     | `[`        |
| 快进 / 快退     | `→` / `←` | 下一集     | `]`        |
| 音量增大 / 减小 | `↑` / `↓` | 回到开头   | `Home`     |
| 切换连播        | `A`       | 倍速切换   | `R`        |
| 截图            | `S`       | 全屏切换   | `F`        |
| 退出全屏        | `Esc`     | 关闭播放器 | `Ctrl+Esc` |

全屏有两个入口：`F` 是切换（进入与退出都走它），`Esc` 只退出全屏——不能把 `Esc` 复用到 `ToggleFullscreen`，否则非全屏时按 `Esc` 会误进全屏。关闭播放器只保留 `Ctrl+Esc`，单独 `Esc` 不关闭，避免误操作退出播放。

同一物理按键可以有多条绑定：`keyboard/trigger.ts` 把 code 映射为绑定数组，按修饰键完全匹配后取第一条，因此 `Esc` 与 `Ctrl+Esc` 可以共存。`KeyboardConfig` 必须覆盖 `KeyboardAction` 的每个动作，否则按钮 tooltip 会渲染成空括号；`test/keyboard/info.test.ts` 会检查这一点。动作处理只注册在 `usePlayerKeyboard()`，内部统一调用命令层，组件不再各自注册。`bindingMap` 对每个 action 只保留一个处理函数，不得让多个同时挂载的组件竞争注册同一动作。

## 播放器预览图实现

时间轴预览图使用 hls.js 1.7 的 JPEG I-frame 图片轨道，现有调用链如下：

1. **桌面**：`VideoTimeline.vue` 根据鼠标位置计算 `mouseTime`，直接调用本组件的 `useTimelinePreview()`；hover 时间不上抛，控制器不参与预览链路。
2. **触屏**：时间轴不请求预览图，也不显示滑块 tooltip。拖拽滑块与遮罩横滑都只把目标时间写进 `playerStore.seekPreviewTime`，由屏幕正中的 `VideoSeekPreview.vue` 统一请求并渲染「时间 + 预览图」，松手清空后浮层延时淡出。
3. `VideoPlayer.vue` 在主清单加载后把「预览图流是否可用」写入 `playerStore.isPreviewAvailable`（`playback` 切片，随切源重置），并通过 `registerPlayerDriver()` 注册 `getPreviewImage(time)`；具体的 hls.js 图片播放器操作由 `useHlsImagePreview()` 承担。
4. `useTimelinePreview.ts` 处理请求防抖、排队、分片范围复用和加载状态，通过 `getPlayerDriver()?.getPreviewImage` 取能力，驱动不可用时不发请求。
5. 桌面的 tooltip 根据 `isPreviewAvailable` 决定显示预览图与时间，还是只显示时间；取图失败时预览区留空，不能退回转圈图标。
6. `useHlsImagePreview.ts` 创建独立 `img` 元素，调用 `createImageIFramePlayer()`、`attachImage()` 和 `loadMediaAt(time)`，等待图片 `load` 后返回带有 `previewStartTime`、`previewEndTime` 的 `Promise<PreviewImage>`。

### 触屏中间浮层的显隐规则

- 只在非窄屏挂载：竖屏小窗口不显示任何进度预览（时间也不显示），拖动时只有进度条跟着走。
- 预览图必须「停手才取」：目标时间连续变化时不停重置 450ms 计时器，只有手指停住一段时间才发一次请求。
- 手指还按在屏幕上（`seekPreviewTime` 非空）就一直显示，松手后 700ms 淡出；播放一旦恢复（且不在拖动中）立即收起——这块提示盖着的正是画面正中。
- 浮层里不放 loading 图标：既有的「转不完的圈」就是失败态被渲染成加载态导致的，宁可先只显示时间，图到了再换上来。

### 请求合并与缓存边界

- `useTimelinePreview.ts` 默认等待鼠标稳定 250ms 后才请求图片；触屏中间浮层用 450ms。
- hook 保存当前已展示图片对应的 `[previewStartTime, previewEndTime)`。时间仍在该分片范围内时直接复用 `previewSrc`，不重复调用 hls.js。
- 从当前分片移向其他分片时立即设置加载状态。请求执行期间只保留最新的待请求时间，并串行执行，避免快速移动造成并发堆积。
- 请求返回后只要没有排队的下一张就收掉加载态：时间此时可能已经滑出这一格，旧实现会因此把 `previewLoading` 永远留在 true，界面上就是转不完的圈。
- 这里不会预取或长期保存所有分片的 URL。图片数据的底层缓存优先使用 hls.js；`VideoPlayer.vue` 当前通过 `iframeCacheLimit: 10 * 1024 * 1024` 限制其 I-frame 缓存。
- 更换 `playerStore.videoPath` 时必须让旧请求失效，不得把上一视频的异步结果显示到当前视频。

### 生命周期与清理

- `useTimelinePreview.ts` 在 source 变化和作用域销毁时执行 `reset()`：取消防抖任务、清空待请求时间和分片范围、使在途结果失效，并重置展示状态。
- `useHlsImagePreview.ts` 在视频源变化和作用域销毁时执行 `reset()`：取消当前图片加载、移除图片及 hls.js 错误监听、调用 `detachImage()` 并释放图片播放器引用。
- `useVideoMaskGesture.ts` 不注册全局监听器；模板事件随组件卸载自动移除，hook 在作用域销毁时清空尚未结束的触摸手势状态，并主动下发一次 `onSeekPreview(null)`，避免进度预览残留在屏幕上。
- `VideoPlayer.vue` 销毁时继续负责销毁主 Hls 实例、取消动画帧并重置播放器状态。新增异步任务、监听器、定时器、对象 URL 或第三方实例时，必须在 source 切换和组件/作用域销毁的正确节点清理。

预览图功能不得改变主视频加载、TS 缓冲、字幕、播放进度、截图、快捷键或自动连播逻辑。图片轨道不可用或请求失败时只隐藏预览，不得中断主视频播放。

## 首屏加载与全局遮罩

全量系列数据请求期间与路由切换（分包脚本下载）期间，都显示同一个全屏遮罩：`components/common/GlobalLoading.vue`。文案由 `App.vue` 计算——首屏数据未就绪显示「正在加载视频数据…」，否则路由切换中显示「正在加载页面…」。

约束：

- 入口链路（`main.ts`、`App.vue`、`stores/*`、`utils/*`）不得引入 `hls.js`，能力探测统一用 `@/utils/hls-support`。
- 入口不要 `await` 非首屏必要的初始化。播放器偏好（音量、自动连播、字幕开关）在挂载后异步读取，字段是响应式的，晚到不影响正确性。
- 任何新增的「加载中」状态都要保证请求或导航成功、失败、被取消后都能收敛，不允许出现只打开不关闭的分支。路由切换的状态统一由 `router/loading.ts` 的 `loadingGuard` 维护（120ms 延迟 + `afterEach`/`onError` 收起），不要在组件里另写一套。
- 遮罩只允许一层：新增加载来源时合并到 `GlobalLoading` 的文案判断里，不要新加固定定位的全屏层。

首屏链路、失败处理、服务端扫描优化与实测数据见 [docs/modules/web/first-load.md](../docs/modules/web/first-load.md)。

## 路由与滚动位置

主滚动容器是 `App.vue` 里常驻的 `el-scrollbar`（`.el-scrollbar__wrap`），**不是 `window`**：`.container` 与 `.main` 都是 `overflow: hidden`。这决定了滚动恢复只能自己做。

- **vue-router 的 `scrollBehavior` / `savedPosition` 对本项目无效**：其实现最终只调 `window.scrollTo()`，`{ el, top }` 里的 `el` 也只是「滚到该元素」，不会去改元素内部的 `scrollTop`。不要为了用它改成让 window 滚动——固定头部与 sticky 过滤栏都依赖当前结构。
- 位置记忆在 `router/scroll.ts`：`beforeEach` 存、`afterEach` 取，key 用 `history.state.position`。同一路径会被多次访问，按 `fullPath` 记会把不同次访问串在一起。
- **不能用 `history.state.position` 判断「要离开的页面」**：后退时浏览器已经把 history 切到目标页，`beforeEach` 读到的就是目标页的序号，保存动作会把要恢复的值覆盖成 0。用 `currentPosition` 跟踪上一次导航结束时的序号。
- 恢复要 `await nextTick()` 之后再做；内容还没渲染够高时 `scrollTop` 会被截断，`restore()` 会逐帧重试（上限 20 帧）。
- 同一序号换了地址（replace，如搜索页跳详情）不算回退：删掉该序号的记录并回到顶部。
- **`afterEach` 必须先判 `failure`**：vue-router 对重复导航（已在首页再点侧边栏「首页」）、被守卫取消的导航也会调 `triggerAfterEach`，这时历史记录没变，跟着恢复位置等于把用户刚滚到的位置拉回去。这类导航应当什么都不做。
- 回到顶部并入了 `components/common/FloatingTools.vue`（不再有独立的 `BackToTop.vue`）：有「添加」时排在添加按钮下方，没有时自己就是主按钮。位置是 `bottom: max(88px, calc(var(--filter-sheet-h, 0px) + 28px))`——28px = 工具栏离底 12px + 16px 呼吸；首页那条工具条的高度是量出来的（桌面 87px、展开标签后 150px+），写死数字必然被它压住。**12px 必须与 `views/index.vue` 的 `--filter-float-gap` 一致**，这条变量挂在 `.filter` 上，浮动件读不到，只能各写一份。显示阈值 400px 在 `App.vue` 的 `BACK_TO_TOP_THRESHOLD`，滚动量由 `el-scrollbar` 的 `scroll` 事件提供。
- 容器由 `App.vue` 挂载后经 `setScrollTarget()` 注入，直接写原生 `wrap.scrollTop`：同步生效并照常派发 `scroll` 事件；实例的 `setScrollTop` 是异步的，逐帧重试会读不到刚设进去的值。
- **首页必须被缓存**：`<keep-alive :include="[WebRoute.INDEX]">` 按组件名严格比较，而 `<script setup>` 默认用文件名推断出 `index`，因此 `views/index.vue` 显式 `defineOptions({ name: WebRoute.INDEX })`。不匹配时后退会重建列表、分页回到第一页，翻到第 N 页的位置就再也恢复不了。
- **详情页 / 季页按资源 id 重建**：`App.vue` 用 `router/view-key.ts` 的 `viewKeyOf()` 给视图绑定 `:key`（系列 `seriesId`、季 `seasonId`）。这两个页面各自只有一个路由记录，从搜索页 `replace` 进入另一部作品再物理返回时只有路径参数变化，不设 key 会复用旧组件实例、`setup`/`onMounted` 不重跑，页面停在刚离开那部作品的数据上。只改末段标题名时 id 不变，不重建也不重复请求；其他页面保持无 key。**`<keep-alive>` 的直接子节点只能是唯一组件**，相关说明注释要放在 `<router-view>` 外层，放进 `<keep-alive>` 内会多出注释节点并让 Vite 报 `<KeepAlive> expects exactly one child component`。
- **移动端路由切换滑动过渡**：`App.vue` 把 `<keep-alive>` 包在 `<Transition :name="routeTransitionName" :css="!!routeTransitionName">` 中，方向由 `router/transition.ts` 的纯函数 `resolveRouteTransitionName()` 判定（用例 `test/web/route-transition.test.ts`）：桌面与 `prefers-reduced-motion` 不动；底部标签之间（首页 / 收藏 / 历史 / 设置，含设置子路由）不动；TabBar 从详情 / 搜索等页面用 `replace` 跳标签（`position` 不变且目标是标签）也不动；其余按 `history.state.position` 大于 / 小于前值判前进 / 后退，搜索页 `replace` 开详情仍算前进，`position` 缺失按前进。过渡规则与 DOM 固定细节见 [docs/modules/web/route-transition.md](../docs/modules/web/route-transition.md)。
- **路由页面必须是单元素根，fixed 浮层要 Teleport**：`<Transition>` 直接子节点只能有一个元素根；页面返回 Fragment（如把悬浮层做成根元素兄弟）会让 Vue 报 `Component inside <Transition> renders non-element root node that cannot be animated` 且该页过渡失效。过渡期间根元素带 `transform` / `will-change: transform`，会成为 `position: fixed` 后代的包含块——折叠按钮、`VideoBox` 等挂视口的浮层必须用 `<Teleport to="body">`（放在页面根元素内部保持单根），否则会被钉在整页内容底部而不是视口。季详情页的 `VideoBox` 同样处理。
- **离场页固定到原可视位置**：`onRouteBeforeLeave` 仅在本次有过渡名时把离场根元素 inline 设成 `position: fixed` + 切换瞬间的 `getBoundingClientRect()`（`top/left/width/height`、`margin: 0`、`box-sizing: border-box`），等新页接管文档流并配合 `scrollGuard`，旧页不会跟着滚回顶部或撑高容器；`after-leave` / `leave-cancelled` 清掉这组 inline 属性（keep-alive 页之后还会挂回）。`.main-scroll > .el-scrollbar__wrap` 设 `overflow-x: hidden` 防页面横向拖出滚动条；`App.vue` 的 `.route-forward-*` / `.route-back-*` 负责位移与层级（覆盖页 `z-index: 2` + 主题底色，下层 `z-index: 1`），`prefers-reduced-motion` 下过渡时长关闭。

## 图片渲染

列表与详情页的图片统一用 `components/common/AppImage.vue`，**不要再直接写 `el-image`**。它做两件事：

1. **按固定基准压缩**：把原图缩到「海报基准宽 220 × 清晰度倍数（默认 2.5）」再交给浏览器。卡片 183px、详情页海报 220px，原图常是 1300–4000px，浏览器直接缩到 1/7 时降采样质量有限，细线与文字边缘出锯齿（用户报的「预览失真」）。**大图压得狠、小图几乎不动，是「按固定基准定目标」的必然结果，不需要再加分级参数；也不要改回按容器实测宽度算——那会给同一张封面留两份 blob。**
2. **加载期流光占位**：半透明玻璃块 + 10° 斜向柔光扫过（Material / Spotify 骨架屏范式），只在进入视口后出现。

- **`src` 永远是原图**：压缩结果只写进内部 `displaySrc`；`preview` / `previewList` / `initialIndex` 交给 `el-image` 预览层，点开看的是原图。
- **两项设置都在设置页「图片」**（本机 settings 表）：清晰度倍数（1x–4x、步长 0.5、默认 2.5x，目标宽度 = 海报基准宽 220 × 它）与压缩阈值（50–2000KB、步长 10KB、默认 200KB、刻度 50/500/1000/2000，右侧数字点击即全选可手输）。**超过阈值才压，结果不设体积上限**——体积由像素决定，目标尺寸按基准算自然收敛；为凑 KB 数降质量只会掉清晰度。
- `compress` 是「是否允许压缩」的开关（默认开）。跨域图没有 CORS 头，`fetch` 必然失败并退回原图——`CreateEntryDrawer` 的 Bangumi 封面因此仍用 `el-image`。
- **进入视口前 400px 就开始加载**（滚动快也不会看到空白），并发 3，结果按 `src|阈值|倍数` 缓存在内存；失败不报错、不阻塞。
- **每张图只请求一次**：`fetch` 到的字节要么重编码、要么原样包成 objectURL（`sourceUrls` 按 `src` 去重），`<img>` 永远吃 blob。别再让「不压」的图直接 `src=原图`，那会走第二次请求。
- **不做缓存淘汰与 objectURL 释放**：全部加起来几 MB，淘汰/`revokeObjectURL` 只会换来重新解码、重新请求，还可能打断正在显示的图。已明确放弃，不要加回来。
- **观察器的 `root` 必须是滚动容器**：`rootMargin` 只扩 `root`，默认视口会被中间那层 `overflow: auto` 裁掉，提前量等于没写（实测视口下方 329px 的卡片在 `root: null` 下判不相交，快滚/跳转会停在占位）。`useAppImage` 的 `nearestScrollParent()` 负责找。
- **同一张原图只压一次**：目标宽度 = `220 × 倍数`、与容器无关（2.5x → 550），列表与详情共用同一份 blob；`peekDisplayImage()` 让再挂载的图跳过占位动画。**不要**改回按容器宽度算，也不要再加「宽度阶梯」——前者会给同一张封面留两份 blob，后者只会把 550 抬到 560。
- **不做视口外卸载**：压缩图只有几十 KB，卸载换来的是滚回来时重新解码，收益为负（已评估）。
- **占位配色在主题里**（`themes.scss` 的 `shimmer-*`，白色蒙版，不要掺黑或掺主题色——前者是脏块、后者在亮背景主题上糊成一片）；节奏 `--shimmer-duration` 在 `assets/root.scss`；相位由 `utils/shimmer.ts` 按全局时钟计算，保证后出现的占位与正在跑的同相位。占位最少展示 300ms，避免一闪而过。**`.is-shimmering::after` 是全局类（`assets/root.scss`）**，`AppImage` 图片加载期与详情页 `DetailImage` 数据等待期共用，不要挪回组件 scoped 样式；详情页两页给 `DetailImage` 传 `:loading="status.waiting"`，加载中不显示「暂无图片」。
- 纯逻辑（要不要压、压到多大、阈值归一化）在 `planImageCompression()` / `normalizeImageMinBytes()`，用例在 `test/web/image-compress.test.ts`、`test/web/image-settings.test.ts`；改预算或阈值范围必须同步改用例。

实现细节、竞态与已知限制见 [docs/modules/web/image-render.md](../docs/modules/web/image-render.md)。

## Vue 组件规范

### 提取组合式逻辑

组件只保留与模板、组件事件和局部交互强关联的代码。出现可复用逻辑、独立异步流程、复杂状态协调或较多生命周期清理时，应提取为当前业务目录下的 hook；跨业务通用逻辑放入 `src/utils/`。

hook 必须明确资源所有权，并使用 `onScopeDispose()`、VueUse 自动清理能力或组件生命周期及时释放监听器、定时器、动画帧、请求、缓存引用和第三方实例。不能只提取代码而把清理责任留回组件。

### Props

`defineProps` 必须由字面量变量 `props` 接收：

```ts
const props = defineProps<{
	previewSrc?: string;
}>();
```

禁止解构 `defineProps()`，也禁止只调用而不接收结果。脚本与模板中都必须显式通过 `props.xxx` 读取属性；模板内不得直接使用属性名：

```vue
<img v-if="props.previewSrc" :src="props.previewSrc" alt="" />
```

### 模板引用

Vue 模板引用只允许使用 `useTemplateRef('ref名称')`：

```ts
const videoRef = useTemplateRef('videoRef');
```

禁止使用 `ref<类型>()` 或 `ref<类型>('')` 承接模板元素或子组件实例。普通响应式业务数据仍使用 `ref()`、`reactive()` 等 Vue API。

**不要给 `useTemplateRef` 传泛型参数**：类型由 `vue-tsc` 从模板里对应的元素或组件自动推断，手写的泛型只是在覆盖真实类型，容易写错（把组件实例写成 `HTMLElement`、把 `SVGPathElement` 写成 `Element`），也会让后续模板改动不再被类型检查发现。

```ts
// 正确
const listRef = useTemplateRef('listRef');

// 禁止
const listRef = useTemplateRef<ComponentPublicInstance>('listRef');
const path = useTemplateRef<SVGPathElement>('path');
```

### 布尔状态

**模板里要读**、或者一个组件 / composable 里**有好几个**「开 / 关」开关时，用 `useVueStatusRef()`（`status-ref/vue`，`.vue` 里已自动导入），不要写 `const xxx = ref(false)` 再到处 `xxx.value = true/false`。只有一两个布尔、又只在纯 TS 内部用的，直接 `ref()` 更省事——不要为了「统一」把单个开关套进去：

```ts
// 值得：模板里按状态分支，且不止一个开关
const status = useVueStatusRef('loading', 'dragging');
status.onLoading();
status.offDragging();
status.toggleLoading();

// 初始值为 true 时用 as const 交给类型推断
const status = useVueStatusRef(['expanded', true] as const);

// 模板里到处 status.loading 更好读；单个局部标记则不必
const loading = ref(false);
```

模板里读 `status.loading`，写入只走 `onXxx()` / `offXxx()` / `toggleXxx()`。**`v-model` / `v-model:visible` / `@visible-change` 这类只回传布尔值的入口**，用一个小的 `setXxx(value: boolean)` 把真假翻译成 on/off，不要让组件模板直接给状态赋值。

**例外：只有一个布尔、且唯一写入口就是 `v-model` 的弹层显隐**。这种状态没有「多个命名转换」可表达，包一层 `setVisible()` 只是把 `ref` 的赋值绕一圈，`ref` + `v-model:visible="visible"` 更短也更直白（`DetailStatus` / `DetailTypes` 就是这个形状）。判断口径是「有没有非赋值的语义」：只是开 / 关，用 `ref`；有 `loading` 之外的业务含义、或要和其它开关一起读，才用状态引用。

状态引用比 `ref` 多一层 `customRef` 与代理，**不要为了统一把单个开关也换掉**；评审时按「读起来更简单」判断，而不是按「是否用了 status-ref」判断。

纯 TS 模块（`hooks/`、`composables`、`stores`）里必须**显式** `import { useVueStatusRef } from 'status-ref/vue'`：Vite 的自动导入只处理 `.vue`，直接跑单测或其它入口时没有这层注入。

边界：播放器状态切片（`player/state/*`）、Pinia 的数据就绪标记、`routeLoading`、`utils/permission` 的配对状态属于**领域状态**，仍用 `ref` 并由各自的具名 setter 收口；`utils/dialog`、`utils/drawer` 这类命令式挂载的宿主开关也只有一个，同样用 `ref`。这条约定针对组件与 UI composable 里成组的交互开关。

### 标签闭合

`<slot>` 必须写显式闭合标签，禁止自闭合；其余标签按组件处理，无子内容时用自闭合：

```vue
<!-- 插槽：必须闭合 -->
<slot></slot>
<slot name="footer"></slot>

<!-- 禁止 -->
<slot />
<slot name="footer" />

<!-- 组件：自闭合 -->
<component :is="icon" />
<Transition name="fade"><div></div></Transition>
<Refresh />
<SeriesCard :series="series" />
<el-input v-model="form.baseUrl" />
```

只有 `slot` 受此约束：它是内容分发占位，不是组件实例，写成 `<slot />` 时插槽边界和「漏写闭合的标签」在模板里无法区分。`component`、`transition` 这类内置组件以及自定义组件、Element Plus 组件都用自闭合，补成 `<Refresh></Refresh>` 只是噪音。HTML void 元素（`img`、`br`、`input` 等）与 SVG 自闭合图形（`path`、`circle` 等）本来就没有闭合形式。

检查方式（仓库根目录执行，非零退出即有违规）：

```powershell
node scripts/check-vue-tags.mjs
```

### 注释与复杂度

复杂异步流程、竞态处理、缓存边界、坐标或时间换算、资源清理等关键节点应及时添加中文注释。注释应解释设计原因、边界条件和不变量，不要复述代码表面动作。

脚本和样式实现都应保持克制，优先复用已有组件、hook、store、工具函数和样式 token。不要为局部需求引入过度抽象、深层嵌套或与当前架构并行的新状态链路。

## 样式与主题

- 组件样式默认使用现有 scoped SCSS、`@/scss/token.scss` 和 `sass:map` 访问主题值。
- 样式必须以尽可能少的代码实现目标效果：优先复用现有容器结构、已有类、Element Plus 能力和主题 token，不新增装饰性过渡、阴影、渐变、多层包裹或仅用一次的类。出现“为了好看”而增加的样式一律视为过度设计。
- 只有当现有 DOM 结构无法承载交互或布局时，才允许新增元素或类；新增前先确认能否用现有选择器、属性选择器或样式复用完成。
- 视觉调整应延续现有布局、间距、圆角、加载反馈和 Element Plus 使用方式，避免为单一功能增加大面积装饰、复杂动画或过多层级。
- 需要让某个模块随主题变化时，新增颜色必须先在 `src/scss/mixin/themes.scss` 的 `themes()` 中声明对应 CSS 变量，并同步加入 `$theme` 映射；组件内再通过 `map.get(token.$theme, '变量名')` 使用。
- 播放器居中音量 HUD 的背景、边框和投影分别使用 `video-volume-tip-bg`、`video-volume-tip-border`、`video-volume-tip-shadow`，各主题根据主色生成对应的半透明层次。
- 不得在组件中硬编码仅适配某一个主题的主色。新增或修改主题变量后，至少检查全部现有主题类下的可读性、对比度和切换效果。
- Element Plus 的组件适配集中在 `src/assets/elements/`（一个组件一个文件，`elements.scss` 汇总登记），页面与业务组件只写布局、不再覆盖 `--el-*` 变量；滚动区域统一用 `el-scrollbar`，不使用原生滚动条。职责划分、`d-*`/`l-*` 变量语义与三个权重陷阱见 `docs/modules/web/element-theme.md`。
- **详情页与季详情页的骨架样式走 `src/scss/mixin/detail-shell.scss`**（`root` / `root-mobile` / `top` / `top-mobile` / `info`）：根容器留白与「海报 + 信息列」横排是两页唯一的同尺寸部分，其余版面（`.title-row` 的对齐、`.title` 的最小宽度、窄屏标题字号、`.actions`）属于各自页面的决策，不要为差异给 mixin 加参数——那会变成「一个 mixin 两种外观」。两个页面也不要再抽「整页外壳组件」：模板真正重复的只有约 20 行容器，抽出来需要 5 个以上插槽且 scoped 选择器跨组件失效。

## 移动端适配

- **断点只有一个来源**：`src/utils/device.ts` 的 `MOBILE_BREAKPOINT = 768`（`isMobileWidth()` 为「小于等于」，与 CSS 的 `max-width` 同义）。`src/scss/token.scss` 的 `$mobile-width` 必须与它相等，`test/web/device-breakpoint.test.ts` 会读 SCSS 校验。禁止在组件里另写 `768`。
- **样式媒体查询走 `scss/mixin/device.scss`**：`@include device.mobile { … }`、`device.desktop`、`device.coarse-pointer`、`device.short-viewport`。组件里不要再出现 `@media (max-width: …)` 字面量，也不要写 `720px` 这类「差不多」的断点——两套值迟早会分叉。
- **JS 判定统一在 `utils/device.ts`**：`isMobileWidth()`（同步判宽度）、`useMobileWidth()`（同一断点的响应式版本，走 `useMediaQuery`）、`useCoarsePointer()`（有没有 hover）、`isHandheldDevice()`（是不是手机）、`usePcOnly()`（能否用电脑端功能）。原来单独的 `utils/pointer.ts` 已合并进来，不要再新建按能力拆分的判定文件。
- **三个维度不要互相替代**：横屏手机宽 812 不满足窄屏，但仍然没有悬停；电脑浏览器缩到 375 满足窄屏，但仍然是电脑。判断「用什么交互」用 `useCoarsePointer()`，判断「给不给这个功能」用 `usePcOnly()`，判断「排几列」才用宽度。
- **JS 只决定渲染哪套导航**，版面一律用 `@media (max-width: #{$token.$mobile-width})`。`stores/device.ts` 的 `mobile` / `desktop` 类名是语义标记，不要用它做布局切换。store 的判定来自媒体查询（`useMobileWidth()`），窗口或设备模拟切换时即时更新；不要再退回「监听 `resize` + 节流」，节流器丢掉唯一一次 `resize` 会让布局卡在旧形态。
- **导航两套**：桌面 `sidebar/Struct.vue`（左侧浮动条），窄屏 `sidebar/TabBar.vue`（底部标签栏），由 `sidebar/Sidebar.vue` 按 `isMobile` 用 `v-if` 二选一。入口列表统一在 `sidebar/items.ts`，新增页面只改那一处。
- **主区留白**：桌面 `.main` 的 `padding-left` 预留 `$menu-width + $main-padding`；窄屏归零、横向改用 `$mobile-padding`，并在 `.main-container` 底部垫出 `$tabbar-height + env(safe-area-inset-bottom)`，否则最后一行被标签栏压住。
- **让开标签栏**：任何 `position: fixed` 落在底部、或 `position: sticky; bottom` 的元素都要加上标签栏与安全区的高度（现有：`BackToTop`、首页 `.filter`）。页面如果再引入自己的吸底栏，同规则处理。
- **页面自带左右留白必须在窄屏重算**：`views/[seriesId]/[name].vue` 的 `.detail` 桌面用 `50px` 左右内边距并再叠加侧边栏偏移，窄屏不覆盖就会溢出（见 `docs/changes/web/2026-12-01-mobile-detail.md`）。
- **详情页信息面板窄屏是「键值信息网格 + 胶囊标签」**：`.detail-metadata` 窄屏 `display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 10px; padding: 12px 10px`，状态与上线时间并排两列（`order: 1`），类型 `order: 2; grid-column: 1 / -1` 独占下一行；`.item` 纵向 `gap: 6px`，标签 12px 在上、值 13px/500 在下（状态与日期统一字号字重），类型胶囊去描边、`border-radius: 100px`、`padding: 5px 8px`、`gap: 6px`、半透明白底（与站内「待补」标签同一视觉语言）。390px 下卡片 214×173 与海报等高、标签可用宽 192px，10 个标签排 3 行（4/3/3）；不要退回标签与值同行并排、混合字号（14/13/12）或 4px 紧凑间距。
- **对话框宽度由 `assets/elements/dialog.scss` 收口**：`openDialog()` 传来的固定像素宽在窄屏由 `max-width: calc(100vw - 2 * $mobile-padding)` 夹住，业务侧继续传「理想宽度」，不要在每个调用点写媒体查询。
- **头部**：`Search` 的根是 `.search-wrapper`（桌面 `flex: 0 1 auto` + 输入框 450px，窄屏 `flex: 1`）；`GlobalActions` 窄屏走 `is-compact` 只留图标，文案交给 `aria-label`。不要给 `.header` 的左右两组恢复 `flex: 1`，那会把搜索框顶成整行。
- **触控目标**：窄屏可点区域不小于 44×44，交互元素写 `touch-action: manipulation`。全局已在 `assets/main.scss` 关掉 `-webkit-tap-highlight-color`，不要再单独关。
- **靠 hover 才露出的操作入口必须补 `@media (hover: none)` 常显**（现有：`DetailImage` 的排序按钮、`DetailSeason` 的集数标记、`DetailStatus` 的删除按钮）。触屏上 `opacity: 0` 的元素依然占着命中区，用户既看不见也猜不到。
- **浮层触发看 `useCoarsePointer()`**（`utils/device.ts`，查询 `(hover: none)`），不要用宽度判断：横屏手机宽 812 同样没有 hover，按宽度会判成桌面导致面板打不开。弹层写 `:trigger="popoverTrigger"`，tooltip 在触屏上直接不注册。
- **视口**：`index.html` 已带 `viewport-fit=cover`（`env(safe-area-inset-*)` 才有值）与 `interactive-widget=resizes-content`（软键盘压缩内容区而不是顶飞页面）。新增固定定位元素时要考虑 `safe-area-inset-top/left/right`。
- **只在电脑上提供的功能用 `usePcOnly()`**（`utils/device.ts`）：配对码（设置・客户端）、AI 接口与 Bangumi 配置、详情页的 Bangumi 同步。判据是设备形态（UA + 原生桥），不是视口宽度——电脑缩窄窗口不该丢功能，手机横屏也不该多出来。隐藏入口的同时要跳过对应的数据请求，服务端这些接口只接受本机来源，手机上调用会拿 403（`server/middlewares/local-only.ts`）。
- **`views/setting.vue` 窄屏是纵向堆叠**：`.setting-body` 必须 `align-items: stretch`，否则默认的 `flex-start` 会让面板按内容宽度收缩，右侧空出一条。
- **筛选栏窄屏是一条紧凑分段条 + 可收起的内容段**：`.bar-compact` 里三组小分段控件用竖线分隔（展示：系列/按季、筛选：标签/状态/时间、排序：上线/名称），选项**全部直接可见**、点一下即选中；`.content` 在它下面整行铺开（标签 5 列、时间轴满宽），收起时整段隐藏。收起态整条只有 38px。**这三点都是用户明确要求，改之前先读 `docs/modules/web/index-filter.md` 的取舍记录**：三个开关收起态必须可用；不能只显示「当前值 + 菜单」（多一步且遮住列表）；也不能点一下循环切换（看不到还有哪些可选）。文案收成两个字是为了在 315px 内放下三组，完整说明放在 `title`。条高不写死。
- **开关行放不下时横向滚动，展开按钮不许被挤出栏外**：三组开关加展开按钮约 290px，320–360 宽的机型放不下（实测 375 屏开关区可用 293px、320 屏 238px）。结构固定为 `.seg-area`（`position: relative`）> `.seg-scroll`（`overflow-x: auto`，藏原生条）> `.seg-track`（`width: max-content`，不写就会被 flex 压扁），行尾 `.collapse-toggle` 不参与滚动。两端 `.scroll-hint` 绝对定位、不占宽，底是 `sidebar-bg` 横向渐变 + 小箭头，只在对应方向还有内容时出现（`scrollLeft` 用 1px 容差判定，小数宽度会让严格判等失效），点一下滚六成宽。**不要用实底小圆点压字**（320 屏会盖住相邻选项首字，被否），也**不要给滚动区加 `padding-inline` 给箭头让位**（padding 属于滚动内容，滚到中间跟着走，边界判定还会抖动）。
- **物理返回交给页面判断**：安卓壳按下返回键先执行 `window.__APP_HANDLE_BACK__()`（`web/src/native/back.ts`），页面内 `history.state.back` 有值才 `router.back()` 并返回 `true`；停在底部标签页时返回 `false`，由壳提示「再按一次退出」。底部标签用 `router-link replace`，标签之间不留历史——否则返回键会在标签之间来回退，最后才退出。
- **触屏靠点击展开，不靠悬停**：`IndexFilterOptions` 在紧凑版面不裁切也不浮出，标签全部铺开、由过滤栏内容段自己滚动；`IndexTimeAxis` 收起态第一下只展开、不划选，展开后回到文档流（`.axis-wrap` / `.time-axis.expanded` 都是 `position: static`），把过滤栏向上撑高而不是盖住上面的控件。桌面才用浮层（`bottom: calc(100% + 2px)` 等），两套形态不要混用。
- **时间轴在触屏要支持双指缩放**：滚轮缩放没法用在手机上，`IndexTimeAxis` 用 `touchstart/move/end` 实现捏合，饼图上双指落下时先 `cancel()` 掉单指划选，`.time-axis` 的 `touch-action` 必须是 `pan-y`（不能用 `none`，否则纵向滚页面失效）。
- **列表左右留白与列间距同值**：窄屏两列各约 151px，屏幕边到卡片、两列之间都是 24px（页面 `$mobile-padding` + `.index` 的 `padding-inline`）。只想收窄封面就调 `IndexList` 的 `column-gap`，不要改卡片宽度。

## 兼容性与修改边界

一切修改必须保持现有功能和外部接口不变，除非需求明确要求改变。修改播放器时尤其要检查主视频播放、seek、缓冲区、字幕、音量、倍速、全屏、截图、剧集切换、自动连播和快捷键行为。

修改范围应聚焦需求涉及的组件和模块。不要顺便重构无关代码、批量改写样式或改变 store/API 契约；确需调整公共接口时，应先检查全部调用方以及 source 切换、组件销毁和异步竞态场景。

## 文档同步要求

每次修改 `web/` 内的代码、样式、配置、依赖或运行方式，都必须同步检查并维护本 `AGENTS.md`：

- 优先更新已有章节，记录当前有效的架构、职责、调用关系、生命周期和约束，不把文档写成修改日志。
- 新实现替换旧实现后，应删除或修正过时描述，不能保留互相冲突的方案。
- 纯局部实现没有改变架构结论时可以不增加条目，但必须确认本文档仍准确。
- 提交前应对照实际代码复核文档，尤其关注新增 hook 的清理方式、组件公开接口、事件流、缓存策略和主题变量。
- 同一次改动还必须在 `docs/changes/web/` 新增变更记录、更新 `docs/changes/INDEX.md`；子功能细节超过约 40 行说明时写入 `docs/modules/web/`，本文件只保留摘要和链接。规范见 `docs/changes/README.md`。

## 验证要求

前端修改后至少执行：

1. `git diff --check -- web`，检查补丁格式和空白问题。
2. 在 `web/` 下执行 `npm run type-check`（仅用于开发排查，不参与构建；全新检出未生成声明文件时需先跑过 `dev` 或 `build`）。
3. 涉及构建配置、样式资源或生产行为时执行 `npm run build`（直接 `vite build`，不执行类型检查）。
4. 修改过模板时，在仓库根目录执行 `node scripts/check-vue-tags.mjs`，确认没有自闭合的 `<slot>`（见「标签闭合」）。
5. 涉及交互时手动覆盖正常状态、加载状态、失败状态、快速连续操作、视频源切换和组件销毁。
6. 涉及响应式布局或主题时检查主要桌面/移动尺寸及全部现有主题，确认没有重叠、溢出或主题失配。
7. 在仓库根目录执行与改动相关的用例（范围见根 `AGENTS.md` 的「验证范围」），新增或修改的逻辑必须有对应用例；只有触发全量条件时才跑 `pnpm exec vitest run`。
8. 以上全部通过后，按根 `AGENTS.md` 的「提交时机」立即提交这一批改动，不得留到下一批功能开发后再一起提交。

纯逻辑（过滤、排序、分组、时间换算等）必须先抽到 `src/utils/` 下的纯函数模块并补测试，再写组件；测试放在仓库根目录 `test/web/`，以普通对象作为输入，不依赖 DOM、Pinia 或网络。组件只负责把状态接到这些函数上，避免把可测逻辑埋进模板事件里。
