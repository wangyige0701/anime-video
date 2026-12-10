# 同步确认页选择主季：候选是本次同步的季，唯一季默认选中

## 背景

标题退出投影后，「系列资料从哪一季来」只剩主季一个指针，但同步对话框里没有入口：
用户同步完只能去详情页标题行再切一次，而且新系列第一次同步时「谁是主季」完全由服务端
自动规则决定（第一个绑上条目的季），没有任何确认步骤。

用户要求：**同步这一步要能选把哪一季应用为主季，只有一个就默认选中唯一季。**

## 做了什么

### 接口

- `schema/bangumi-sync.ts`：`series.mainSeasonId`（可选，`trim().min(1)`）；
- `integrations/bangumi/sync.ts`：
    - `ApplyInput.series.mainSeasonId`；归属校验（`seasonById` 里有没有）放在**所有写入之前**，
      非法 id 整次 400，不会留下半套数据；
    - 真正 `setMainSeason()` 放在**季资料写完之后**：指针指向的那一季可能正是本次才写好资料的，
      提前设会让页头短暂读到旧值；
    - `ApplyResult.series` 记 `'mainSeasonId'`。
- 自动规则（写 `subjectIds` 时系列没有主季就设该季）保留，只在用户没提交 `mainSeasonId` 时生效。

### 前端

- `useBangumiSync`：
    - `mainSeasonOptions` = `preview.seasons` 的 `{ id, label: 季标题 || 目录名 }`，
      **只列本次同步涉及的季**——用户看的是「这次同步会写成什么样」，从同步范围外挑主季说不通；
    - `selectedMainSeasonId`：用户选的若在候选里就用它，否则落到第一季；
      于是**唯一季天然被默认选中**，新系列同步完就有主季；
    - `applyInput` 只在系列级、且选中值与打开时不同时提交，所以「没动就不写」；
- `ProfileStep`：「系列资料」分组里新增「主季」行（`el-radio-group`），
  行尾状态分三种：保持当前值 / 将切换 / 将设为主季；只有一季时禁用但保留选中态（没得选，但要看得到）；
- `summarizeSelection()` 增加 `mainSeason` 计数，只切主季时页脚显示「将写入 1 项：主季」，
  不会被当成空提交拦掉。

### 顺带修的样式问题

`el-radio-group` 是一个整体，外层 `.row-body` 的 `gap` 只会把它整体推开，两个选项之间仍然贴在一起。
间距改为加在 `el-radio-group` 自己身上（`display: flex; flex-wrap: wrap; gap: 4px 16px`），
长标题也能换行。

**选项文字色**：EP 的选中态 label 取 `--el-color-primary`（这里是主题紫），落在同样偏紫的分组底上
几乎看不见。改为按主题色阶定两档：未选中 `l-5`、选中 `l-7` + `font-weight: 600`。
选中的是**带主题紫调的浅色（60% 白 + 40% 基色）**，不是纯白也不是高色阶（`l-8 / l-9` 的紫调
会被稀释到接近白，正是要避开的）；靠亮两档 + 字重区分，而不是靠白度抢注意力。

## 验证

- `server/test/video.test.ts`：跨系列用例改成走 `applyChangeSet([main], { series: { mainSeasonId } })`
  切回本系列的季，并断言非法 id 被拒（错误信息含「主季」）；
- `test/web/bangumi-sync.test.ts`：汇总补 `mainSeason` 字段，新增「只切主季也计一项、文案说得出是主季」；
- Edge 实测三个系列：
    - 「乡下大叔成为剑圣」（2 季）：默认选中当前主季「正片」、状态「保持当前值」；
      点第二季 →「将切换」+ 页脚「将写入 1 项：主季」；点回 →「未勾选任何变更」；
    - 「我们不可能成为恋人」（2 季、无主季）：默认选中第一季、状态「将设为主季」；
    - 「BanG Dream! Ave Mujica」（1 季、无主季）：1 个选项、默认选中、禁用、状态「将设为主季」；
    - console 0 warning / 0 error。

## 未验证

- 真实库写入：`apply` 的落库没有在你的库上执行（只跑了只读流程与界面交互）。
