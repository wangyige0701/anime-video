# 主季入口改成弹层列表：季标题可读，长标题不挤

## 背景

主季切换器先是 `el-select`，两轮反馈都指向同一个问题：**选项是季标题时下拉框放不下**。

- 初版选项写「第 N 季」：用户指出季里不全是按顺序编的正片，还有 OVA / 特别篇单独占一季，
  编号看不出那是哪一季；
- 改成季标题后，106px 的输入框只能显示开头几个字，长标题（「XX 第二季」）全被省略，
  选起来靠猜；把宽度加到 140px 又去挤标题行（1080 下信息列只有 420px）。

## 做了什么

### 1. 触发器 + 弹层列表

`MainSeasonSwitch` 不再用下拉：

- **触发器**是一个按钮（最大 148px，当前季标题省略 + 箭头，原生 `title` 给全名），
  与旁边 32px 的「同步 Bangumi」按钮齐平；
- 点开 `el-popover`（宽 264px，按 `popper-class` 覆盖 Element Plus 的亮色）：
  顶部一行「资料取自哪一季」，下面是季标题列表，**长标题换行显示**，当前项高亮 + 勾选；
- 列表最大高 280px，季多的系列内部滚动，不改页面高度。

弹层内容虽被 teleport 到 body，但元素仍带本组件的 scope 标记，所以内容样式单独写在
`.season-list` / `.season-option` 这些顶层选择器上，不能挂在 `.main-season-picker` 之下。

### 2. 选项文案：季标题优先

`mainSeasonOptions()` 的 label 取 `season.title`，只有标题为空才退回「第 N 季」。
候选范围也扩到**页面上的全部季**（本系列 + 合并成员），服务端按 `mergedIds` 认归属。

### 3. 传新数组给子组件

`seasons` 是 shallowRef，`rebuildSeasons()` 原地 `splice` 后 `triggerRef`，**数组引用不变**。
直接传它，子组件里读 `props.seasons.length` 的 computed 会一直停在首帧的空数组上
（引用没变 → props 不更新 → computed 不重算），下拉/列表永远不出现。父组件因此传
`mainSeasonSeasons = computed(() => [...seasons.value])`。

### 4. 布局兜底

触发器比下拉窄（148 → 实际内容宽度 66~148），但 `.actions` 仍允许组内换行：
800px 视口下信息列只有 316px，长标题时三个操作会分两行，不产生横向滚动。

## 验证

- `test/web/season-profile.test.ts`：选项名取季标题、空标题退回编号、合并成员季标题照原名；
- `vitest run test/web/season-profile.test.ts test/server/main-season.test.ts server/test/video.test.ts`
  三文件通过（按用户要求不全量跑）；
- `web type-check`、`oxfmt --check`（改动文件）通过；
- Edge + playwright-core 实测（console 0 warning / 0 error）：
    - 合并组页面（1920/1080）：触发器显示当前季标题，弹层列出两个季标题，当前项高亮；
    - 长标题系列（1920/1080）：两条 24 / 32 字的季标题在弹层里完整换行，弹层右边界不超出视口；
    - 7 个宽度（1920/1440/1280/1080/900/800/780）：无横向溢出，1080 起操作整组换行靠右；
    - 390（移动端）：整块不渲染。

## 未验证

- 真实点击某项后服务端写入并即时刷新页头，只有单测覆盖（`server/test/video.test.ts` 的跨系列用例）；
  实测时没有往用户真实库写数据。
- 季标题与系列标题完全相同的季（同步前的默认数据），触发器上会与页头大标题重复显示；
  这是数据本身如此，未做「与系列标题相同时改显示目录名」的处理。

## 主要文件

- `web/src/components/detail/MainSeasonSwitch.vue`
- `web/src/utils/seasonProfile.ts`（`mainSeasonOptions()`）
- `web/src/views/[seriesId]/[name].vue`（`mainSeasonSeasons`、`.actions` 换行、主季解析范围）
- `test/web/season-profile.test.ts`、`web/AGENTS.md`
