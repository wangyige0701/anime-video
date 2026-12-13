# 详情页与季详情页：抽播放映射与骨架样式，不抽整页组件

## 背景

`views/[seriesId]/[name].vue`（1062 行）与 `views/season/[seasonId]/[name].vue`（578 行）
结构相似：都是「海报 + 右侧信息列 + 集列表 + 播放器浮层」。先逐块量了重复量，再决定抽什么。

## 事实核对（改动前）

| 层       | 真正逐字/同值重复                                                                                                    | 差异与不可抽的部分                                                                                            |
| -------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 模板     | `.top` 的容器结构、两处 `DetailDescription`、`DetailMetadata`、`VideoBox`，约 20 行                                  | 标题行操作（主季/收藏/同步 vs 无）、返回胶囊（季有）、`el-collapse` accordion + `v-for` vs 单季、收藏入口位置 |
| 脚本     | `play()` 的 `VideoPlayData` 映射（15 行）、`editable` + `showBangumiSync`、`settingsStore.ensure()` 入口、`onBeforeUnmount` | `handleReplaced`（系列多「最后观看」回写与成员刷新）、`openImageManage`（提交路径不同）、`onMounted`（装配不同）、`handleApplied` 完全不同 |
| 样式     | 根容器留白（桌面 + 窄屏）、`.top`、`.info`、窄屏 `.top`，合计约 30 行声明                                             | `.title-row`（`wrap+center` vs `baseline`）、`.title`（`min-width: 240px` vs `0`）、窄屏标题字号（16 vs 12）、`.actions`、返回胶囊、`collapse-all` |

结论：**能抽，但只有一部分有必要**。真正重复的是「播放数据映射」和「同尺寸的布局声明」；
业务逻辑与版面决策差异大，强行合并会把两页的分支参数化。

## 改动

1. `web/src/utils/videoPlay.ts` 新增 `createVideoPlayData({ series, season, episode })`：
   只取 `{ id, title }` 结构，季页可以传季的 `seriesId` + 主系列标题，不必构造 `Series`。
   两页的 `play()` 改成一行调用；空值回落（标题空串）与原实现一致。
   `test/web/video-play.test.ts` 两例：字段逐个映射（含 `kind`）、空标题回落。
2. `web/src/scss/mixin/detail-shell.scss` 新增 `root` / `root-mobile` / `top` / `top-mobile` / `info`，
   两页用 `@include` 取用。**只收完全一致的声明**，差异项（标题、标题行、窄屏标题字号）留在页面。

## 不抽整页外壳组件的理由

- 模板重复只有约 20 行，其余是插槽位置。要抽需要标题、标题操作、返回、移动端标题附加项、
  列表 5 个以上插槽；两页模板合计 203 行会变成外壳约 90 行 + 两页各约 60 行，**总量不降**。
- `.top` / `.title-row` / `.title` 是 scoped 样式，跨组件后选择器失效，必须把样式搬进外壳或改 `:deep`，
  改动面覆盖两个核心页面，收益却是负的（只省 20 行）。
- 与项目现有策略一致：共享靠「下沉到子组件 + 开关」（`DetailSeason` 的 `sortable`、
  `EditableProfile` 的系列/季两个实现），页面骨架保持两份。

## 验证

- **CSS 产物逐条对比**：改动前后各跑一次 `pnpm --filter web build-only`，从 `dist/assets/*.css`
  取出两个页面的规则（去掉 `[data-v-*]`）、规范化空白后按集合比较，**两边各 5 / 2 条、差异 0**
  （含媒体查询块内的 `.mobile-title` / `.top` / `.info` / `.collapse-all`）。
- `pnpm --filter web type-check`、`build-only` 通过；`vitest run test/web/video-play.test.ts` 2 例通过。
- `check-undefined`（588 文件）、`check-vue-tags`、`git diff --check` 通过。
- 没有在浏览器里点播放：字段映射由单测钉住，`play()` 的签名与调用点（`@play`）未变。

## 边界

`openImageManage()`、`handleReplaced()`、`onMounted` 的骨架相似但分支不同（提交方法、成员刷新、
季/系列的装配与兜底），抽出来要加「是否刷新成员」「是否回写最后观看」之类的开关参数，
属于「为了复用而增加分支」，这次不动。后续若再出现第三个调用方再考虑。
