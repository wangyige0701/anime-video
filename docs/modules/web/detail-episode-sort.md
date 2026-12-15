# 详情页剧集拖拽排序

适用文件：`web/src/components/detail/DetailSeason.vue`、`web/src/data/episode.ts`。

## 1. 职责边界

- 负责：详情页季面板内**同一季**的剧集顺序调整与集数数字编辑，包含拖拽交互、季级加载态、失败回滚。
- 不负责：跨季移动剧集、服务端按文件名推导顺序。剧集初始顺序由服务端 `sort` 决定（新文件追加在末尾）；设置集数数字时服务端把该集插入现有顺序。
- **顺序的唯一依据是 `sort`**；集号（`episodeNumber`）只用于显示，改集号不会让集自己移动，但「写集号」这个动作会由服务端把该集插到对应位置（与拖拽共用同一个排序队列）。
- 正常态卡片点击仍然播放，拖拽只能从序号前的手柄发起；编辑集数或集标题期间点击卡片只结束编辑，不启动播放器。

## 2. 数据结构

| 层 | 持有者 | 说明 |
| --- | --- | --- |
| 服务端 | 库文件中 `episodes[].sort` / `episodeNumber?` | `sort` 是持久位置，`episodeNumber` 是可为小数的展示集号；`PUT /episode/:id/sort` 提交目标位置，`PUT /episode/:id/number` 写集号并插入位置，两者都按需重编号并原地重排内存剧集数组 |
| 数据层 | `Season.episodes`（`customRef`） | 通过 `setEpisodes()` 整体替换并触发依赖 |
| 组件 | `episodes: ShallowRef<Episode[]>` | 拖拽用的本地镜像，元素保持原始实例 |

两个关键选择：

1. **必须用本地镜像**。`season.episodes` 是 `customRef`，原地 `splice` 不会触发更新，模板里的“第 N 集”序号会失真；且 `web/AGENTS.md` 禁止原地修改关系数组。
2. **必须用 `shallowRef`**。`ref<Episode[]>` 会做深度解包，把领域对象推导成去掉私有字段的结构类型，`setEpisodes()` 和 `emit('play', episode)` 都会报类型错误；`shallowRef` 只跟踪数组引用，元素仍是原始实例。

## 3. 数据流

```text
props.season.episodes ──watch（原地 splice + triggerRef）──> episodes 本地镜像
        │                                        │
        │                                        ├─ 拖拽：SortableJS 移动 DOM，库内调整数组
        │                                        ▼
        │                                onEnd → triggerRef → commitSort(old, new)
        │                                        │
        │                           status.onSorting()（v-loading 覆盖季面板）
        │                                        ▼
        │                     moved.updateSort(new + 1) → 服务端区间 ±1 平移
        │                                        │
        │        成功：本地 syncSort 全部序号 + season.setEpisodes(新顺序)
        │        失败：updateSort 内部回滚 sort，组件按 onStart 快照恢复顺序
        └────────────────────────────────────────┘
```

- 只提交**被拖动的那一集**：服务端 `doUpdateEpisodeSort` 接收“移动到第 N 位”，按当前 `sort` 推导顺序、移动目标集后统一重编号，逐条提交会互相覆盖位置。
- `onStart` 记录顺序快照；`updateSort()` 返回布尔值表示成功与否，组件据此决定是否回滚。
- 成功后用 `syncSort()` 把其余集的本地 `sort` 对齐到 `index + 1`，与服务端重编号结果一致。
- 点击集号可输入 0 或正数（含小数）；清空集号恢复按 `sort` 显示。编号请求返回整季剧集列表，组件据此更新全部 `sort` 和 `episodeNumber`。**排序只看 `sort`**：`seasonTimeline.buildSeasonRows()` 不解析文件名、也不看 `episodeNumber`，真实集按 `sort` 升序；空集占位没有 `sort`，用它自己的集号当位置插进序列（同步 Bangumi 时服务端按官方顺序重写 `sort`，那时位置与集号一致）。集号只影响显示（`episodeNumber ?? sort`），标签与位置是两件事，不要为了「让标签对上」去改排序。
- 集数编辑**没有确认按钮**：输入框失焦（blur）自动保存、Enter 保存、Esc 取消；保存前先把输入与 `episode.episodeNumber`（缺省按 `null`）比较，相同则只收起编辑、不发请求。Enter 保存后输入框卸载、Esc 先清编辑态，晚到的 blur 由 `saveEpisodeNumber()` 首行的「编辑目标仍是本集且不在保存中」守卫拦掉。也正因如此打开编辑时要聚焦并全选输入框，否则 Enter / Esc 收不到（两个快捷键挂在输入框上）。集标题编辑图标在鼠标悬停卡片时显示，触屏常显。标题失焦可能先于卡片 click，指针按下时的编辑态要保留到本次 click 结束，防止编辑过程误开播放器；集数输入框失焦保存后会结束编辑，点卡片空白处这一下由 `editingPointerClick` 拦住、不播放。编辑态按集 id 记录，并按当前行集合过滤——集被换源或刷新掉时编辑器是直接卸载的、不会走 blur，残留 id 会把这个季的点击永久挡住。

### 服务端顺序一致性

旧实现只对区间内其它集做 ±1 平移，既不修正历史数据里的 `sort` 空洞，也不重排内存中的剧集数组，结果是：写入成功但接口仍按旧数组返回，刷新后顺序回退，之后再拖会算错位置。现在的约束：

- 顺序一律以 `sort` 推导，不信任数组的物理顺序。
- 重排后全量重编号 1..n，顺带修掉空洞与重复。
- `episodes.splice(0, length, ...ordered)` 原地重排缓存数组，保证 `GET /season/:id` 与 `GET /seasons/:seriesId` 立即返回新顺序。

## 4. 加载态

- 使用 Element Plus 的 `v-loading`，挂在季面板内容容器 `.episode-panel` 上；遮罩样式由 `web/src/assets/elements/loading.scss` 全局覆盖，组件内不写遮罩样式。
- 遮罩自身拦截指针事件，排序期间无法再次拖拽，不需要额外的禁用开关。
- 请求返回后无论成功失败都在 `finally` 中关闭加载态。

## 5. 关键约束

- `v-for` 的 `:key` 必须是 `episode.id`，否则 SortableJS 移动 DOM 后 Vue 重渲染会回弹。
- 手柄 `Rank` 图标必须阻止点击冒泡，卡片点击用于播放；热区固定 24×24（图标 16px + 负外边距），与季手柄共用同一套样式。
- 必须传 `clone: (episode) => episode`。拖拽库默认 clone 用 JSON 深拷贝被拖拽项，`Episode` 实例持有 `Ref` 会抛 `Converting circular structure to JSON`，并让用户 `onStart` 不执行、失败快照失效。
- 拖拽动画只用 SortableJS 的 `animation`；不要再给同一列表加 `<TransitionGroup>` 的 `move`，两套 FLIP 会叠加。
- 本地镜像在 `watch` 中原地替换，保持数组引用不变，避免拖拽实例持有过期数组；`shallowRef` 的原地修改必须手动 `triggerRef()`。
- 占位块仅半透明；集数输入框直接贴在行首，不再额外挂保存图标按钮，遵循 `web/AGENTS.md` 的最小样式约定。

## 6. 扩展点与已知限制

- 跨季拖拽需要配置 `group` 并处理目标季的 `sort` 重排，当前未实现。
- 季面板折叠时列表仍挂载（`el-collapse-item` 用 `v-show`），拖拽实例在挂载时创建，展开后即可使用。
- 排序结果不反向影响文件名，也不会触发服务端重新扫描。

## 7. 验证方式

1. `pnpm --filter web type-check`。
2. `pnpm --filter web build` 确认模板与依赖解析正常。
3. 详情页手动验证：拖动手柄改变顺序 → 季面板出现遮罩 → 完成后序号连续，刷新页面顺序保持。
4. 失败路径：断开服务端后拖拽，确认顺序回滚且加载态关闭。
5. 回归：点击卡片仍能播放；折叠/展开季、切换季不报错；连续拖拽不产生重复 `sort`。
