# 详情页集类型标注与切换

适用文件：`web/src/components/detail/DetailSeason.vue`、`web/src/data/episode.ts`、`web/src/api/episode.ts`、`web/src/video/components/VideoTitle.vue`、`shared/episode-kind.ts`。

## 1. 职责边界

- 负责：给某一集设置类型标记（正片 / 特别篇 / OVA / OAD / 自定义文案），并在详情页卡片与播放器标题区显示出来。
- 不负责：排序、分组、播放。集类型只影响标注与 Bangumi 同步时的分类，**不改变集在季内的位置**，也不会把特别篇/OVA 挪到列表末尾。
- 数据来源有两个：Bangumi 同步写入（官方条目平台与剧集 `type` 映射）、用户在详情页手动设置，后者优先，直到下一次勾选该集同步才可能被覆盖。

## 2. 数据结构

| 层     | 位置                                                                | 说明                                                                                                                                  |
| ------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 类型   | `shared/episode-kind.ts`                                            | `EpisodeKind = 'main' \| 'special' \| 'ova' \| 'oad' \| (string & {})`，前后端共用；预设列表 `episodeKinds`，上限 20 字               |
| 归一化 | `normalizeEpisodeKind()` / `isEpisodeKind()` / `episodeKindLabel()` | 空、`main`、`正片`、`unmatched` 都归 `main`；`OVA` 等预设不区分大小写，中文预设文案也归一成值；自定义折叠空白并截断；展示时正片为空串 |
| 持久化 | `.video.json` 的 `episodes[].kind`                                  | 缺省视为 `main`，旧数据无需迁移；自定义文案直接存原句                                                                                 |
| 服务端 | `Episode.kind`（`ServerToPromise` 字段）                            | `PUT /data/episode/:id/kind`，`episodeKindValue` 校验非空、≤20 字、非 `unmatched`；写入与读取配置均经归一化，写后 `waitDataSave()`    |
| 数据层 | `Episode.kind`（`ref<EpisodeKind>`）                                | 乐观更新 + 失败回滚，状态位 `kindRef`；服务端返回值也用 `normalizeEpisodeKind()` 收口                                                 |
| 组件   | `episode.kind` / `episode.kindRef`                                  | 决定标签样式、面板选中态与是否禁点                                                                                                    |

## 3. 交互

集卡片「第 N 集」一行右侧的胶囊标签：

| 当前状态 | 显示                                                       | 点击                                             |
| -------- | ---------------------------------------------------------- | ------------------------------------------------ |
| 正片     | 默认隐藏，悬停卡片显示 `+ 标记`（虚线）                    | 打开选择面板                                     |
| 已标记   | 常驻显示 `特别篇` / `OVA` / `OAD` / 自定义文案（实线亮边） | 打开选择面板（可改选预设、输入自定义或取消设置） |

选择面板（`el-popover` 内容，由 Element 渲染到 `body`，根节点类 `episode-kind-popper`）：

- 标题「集类型标记」；三个预设横排按钮「特别篇 / OVA / OAD」，当前值高亮（主题色描边 + 低透明底）；
- 自定义输入框（`maxlength` 取 `EPISODE_KIND_MAX_LENGTH`），Enter 或点「设置」提交；空输入或「正片 / main」不提交；
- 非正片时显示「取消设置」文字按钮，写回 `main`；
- 选中与当前归一化值相同只收起面板、不发请求；请求期间按 `kindRef` 禁用按钮与输入框，失败由数据层回滚，不额外提示；
- 面板开合用 `kindEditingId` 记录集 id，打开时把当前自定义文案预填进输入框，预设或正片留空。

交互约束：

- 标签与面板必须拦截点击（`@click.stop`）：卡片整体点击是播放；面板挂在弹层里，同样不向卡片冒泡。
- 请求期间 `pointer-events: none` + 降透明度，避免连点。
- 正片态默认隐藏是刻意的：每张卡片都挂一个常驻按钮会让列表显得很吵，只有悬停或当前播放的卡片才露出提示。
- 标签只挂原生 `title`（不做 `el-tooltip`）：标签本身是 `el-popover` 触发元素，且图标/胶囊说明一句话就够。悬停已有 `cursor: pointer` 与自身的 `:hover` 反馈：正片态虚线换实边、已标记态反而压暗，与「点了可以改或取消」的语义一致。

## 4. 样式取舍

- 标签文字用 `l-9`（最亮一级），底色 `d-2`（比卡片默认的 `d-4`、悬停的 `d-3` 更亮），实线边框 `l-3`；正片态虚线边框 + `l-7` 灰字，靠「实线 / 虚线」区分状态，而不是靠颜色；
- 字号 `0.625rem`、内边距 `0 5px`、`line-height: 1.6`，胶囊只比文字高一点，避免在集号行里占出按钮的分量；
- 选择面板样式必须写在**非 scoped** 的 `body .el-popper.episode-kind-popper` 下（Element 把 popover 内容 teleport 到 `body`，原先嵌在 `.season` 的 scoped 选择器匹配不到弹层，页面呈现原生按钮/输入框）。弹层变量覆盖 Element 的 `d-5` 底与 `l-3` 描边，箭头底色同步；面板宽 240px、内边距 14px。
- 面板内部：三等分预设按钮（高度 30px、圆角 8px、`d-4` 底），选中态用主题色实底 + `l-9` 字 + 600 字重；自定义输入为近黑半透明底 + `l-3` 描边，聚焦时主题色描边加 2px 透明环；「设置」按钮 `d-3` 底带描边，所有可点控件都有 `:focus-visible` 主题色轮廓与禁用降透明；「取消设置」是底部左对齐的文字按钮，悬停提亮。

## 5. 同步时的写入规则

`applyChangeSet` 只在 `episodes[].kind` 有值时写类型：

- 预览里的 `kind` 来自官方条目的平台与剧集 `type`：正片条目 `type=0` 为 `main`、`type=1` 为 `special`；OVA/剧场版等独立条目映射为 `ova` / `oad` / 平台文案（详见 `docs/modules/server/bangumi-sync.md`）；
- 前端只为用户勾选的集提交，且只对**已匹配到官方剧集**的集带 `kind`（`unmatched` 只写标题）；提交前经 `normalizeEpisodeKind()` 归一；
- 未勾选的集不提交 → 用户手改的类型不会被批量同步覆盖；
- 勾选了某集 → 标题与类型一起写，因为官方分类与标题来自同一条官方剧集记录；`diffPreview()` 比较类型时也会先归一化，大小写差异不算变更。

播放器标题区的集类型标记由 `episodeKindLabel()` 生成：正片返回空串不渲染，特别篇 / OVA / OAD / 自定义文案原样显示。

## 6. 验证方式

1. `pnpm exec vitest run test/web/episode-kind.test.ts test/web/bangumi-sync.test.ts test/server/bangumi-align.test.ts test/server/bangumi-prompts.test.ts test/server/episode-fields.test.ts`。
2. `pnpm --filter web type-check`。
3. 详情页手动验证：悬停正片卡片出现 `+ 标记` → 点击打开面板选「OVA」→ 标签变为 `OVA` 且刷新页面仍保持；再点开输入自定义文字并设置；点「取消设置」恢复正片；切换主题确认面板与标签配色正常。
4. 回归：点击卡片仍能播放；拖拽排序不受类型影响；同步预览里勾选集标题后，集类型（含 OVA/自定义）与标题一起更新。
