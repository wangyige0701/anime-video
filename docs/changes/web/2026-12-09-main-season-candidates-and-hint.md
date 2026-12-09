# 主季切换器：候选改「有资料的季」，没有候选时给出说明

## 背景

详情页的 `MainSeasonSwitch` 只列「已绑定 Bangumi 的季」，候选不足两个就整块不渲染。
实库核对下来这条口径把入口关死了：

- 42 个多季系列、`subjectIds` 非空的季 **0 个**（旧版同步只写系列字段），
  所以任何系列详情页都看不到切换器；
- 但其中 30 个系列有 ≥2 个季**自带资料**（季标题/简介/日期/类型/状态是可独立编辑的字段），
  这些资料在投影里同样生效——口径绑错了前提。

用户看到「这系列明明好几季」却没有入口，只能得出「功能坏了」。

## 做了什么

### 1. 候选口径：有资料即可选

候选由 `selectableMainSeasons()`（`web/src/utils/seasonProfile.ts`）生成：
本系列里满足 `hasSeasonProfile()` 的季，**外加指针当前指向的那一季**
（那一季没资料也要留在选项里，否则 `el-select` 找不到匹配项会把季 id 原样显示）。

判据来自 `shared/season-profile.ts`，与服务端投影、接口校验是同一份实现——
前端认为是空、服务端能投影出东西，就会出现「下拉里没有它、页头却显示它的资料」。

季目录名从绝对路径的最后一段取（Windows 反斜杠与 POSIX 都覆盖）。

### 2. 没有候选时给一句说明

候选 < 2 时不再整块消失，改为一个灰掉的占位 `暂不可切换`（与输入框同底色、同描边、
同 30px 高度，占的就是下拉将来出现的位置），悬停给出三条：

- 标题、简介、日期、类型与状态都取自主季；
- 本系列有 2 个以上季带资料（同步过 Bangumi 或手填过任一字段）时，这里会出现下拉；
- 合并进来的季属于别的系列，不参与主季切换。

**只在页面上有第二块季面板时出现**（`totalSeasons >= 2`，父组件传 `seasons.length`，
即本系列 + 合并成员）。单季系列多这一行只是噪音；而「页面上明明有两个季、却没有下拉」
正是需要解释的时刻——比如「乡下大叔成为剑圣」：本系列只有 1 季，第二季是**另一个系列**
合并进来的，主季候选永远只有 1 个。

### 3. 窄桌面标题行改换行

1080px 下信息列只剩 420px：标题 + 收藏 + 同步 Bangumi + 主季（136px）后，标题被压到
98px 宽、折七八行。改为给标题 `min-width: 240px` 并把三个操作包进 `.actions`，
空间不够时**整组**换到下一行并靠右（`margin-left: auto`），标题独占一行。

`.actions` 必须是独立容器：没有它，`flex-wrap` 会把三个操作拆到两行。

## 验证

- 新增 `test/web/season-profile.test.ts` 用例：默认标题不算资料、反斜杠路径取目录名、
  任一字段即可选、指针指向无资料季仍在候选、顺序保持；
- 全量 `pnpm exec vitest run` 140 文件 / 1339 例通过；`web type-check`、`web build`、
  `check-undefined`、`check-vue-tags`、`oxfmt --check`（改动文件）通过；
- Edge + playwright-core 实测（console 0 warning / 0 error）：
  - 2 季都有资料的系列（1920）：下拉出现，选项「第 1 季 / 第 2 季」，占位「未设置」；
  - 3 季都没有资料的系列（1920）：出现「暂不可切换」，悬停说明三条齐全；
  - 「乡下大叔成为剑圣」（1 季 + 1 个合并成员，1920）：出现「暂不可切换」；
  - 1920 / 1440 / 1280 / 1080 / 900 / 800 / 780 七个宽度：无横向溢出；
    1080 起标题独占一行、操作换行靠右，标题由 98px 折 7 行变为整行折 2 行；
  - 390（移动端）：整块不渲染（`useEditable()` 为假，样式再叠一层 `display: none`）。

## 未验证

- 选中某一项后服务端返回投影摘要、页头即时变化，只有类型与单测保证：
  实库里所有 `mainSeasonId` 都是空串，没有可切换的真实数据。测试中没有写入真实库。

## 主要文件

- `web/src/utils/seasonProfile.ts`（`selectableMainSeasons()` / `isMainSeasonSelectable()`）
- `web/src/components/detail/MainSeasonSwitch.vue`
- `web/src/views/[seriesId]/[name].vue`（`.actions` 分组、`total-seasons`、标题行换行）
- `test/web/season-profile.test.ts`、`web/AGENTS.md`
