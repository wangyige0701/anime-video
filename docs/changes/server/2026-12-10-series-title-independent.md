# 系列标题退出主季投影，成为系列独立字段

## 背景

上一批把标题也做成了主季投影的一部分，并加了一整套「标题算不算设置过」的特判：
等于季目录名、等于所属系列名都视为默认值。结果是用起来互相打架：

- 把主季切成合并成员的第二季，「简介/日期/类型/状态」全变了，**标题一字不动**，
  看着像切换失败（用户看到的就是这一幕）；
- 更根本的问题：系列标题与季标题本来就是两件事。系列名是整个作品的名字，
  季名是这一季的名字，谁都不该被另一方覆盖；
- 为了让「标题不变」显得合理，界面不得不写一堆解释（弹层注解、占位文案），
  规则越解释越像缺陷。

用户明确要求：**编辑系列标题不能更新成主季标题，两者互相独立，详情页优先渲染系列自己的标题。**

## 做了什么

### 服务端

- `data/main-season.ts`：删除 `pickSeriesTitle()`、`hasOwnTitle()`、`MainSeasonSource.defaultTitles`；
  `MainSeasonFields` / `SeriesProfileStore` 收窄为 `description | date | types | status`。
  `mainSeasonSourceOf()` 只挑这四个字段，标题从类型层面就进不来；
- `data/series.ts`：`readers` 去掉 `title`（基类直接返回配置值），四个投影字段的注释同步；
  `resolveMainSeasonSource()` 不再传 `memberStore.title`；
- `controller/SeriesController.ts`：`updateSeriesTitle()` 直接 `series.updateTitle()`，
  不再走 `profileTarget()`；`profileTarget()` 的注释改为「除标题外四项」；
- `src/library/create.ts`：抽屉里填的系列资料，**标题写系列自身**，其余四项写首季；
  标题不取条目标题（那是季的名字）；
- `shared/season-profile.ts`：删除 `isSeasonTitleSet()`，`SeasonProfileSource` 去掉 `title`，
  `hasSeasonProfile()` 只判四项。

### 前端

- `data/series.ts` / `data/season.ts`：删除 `Season.syncTitle()` 与 `updateTitle()` 里的本地同步；
- `views/[seriesId]/[name].vue`：`updateSeriesTitle()` 只提交，不再同步主季标题；
- `utils/seasonProfile.ts`：删除 `adoptsSeasonTitle()`、`defaultTitlesOf()`、`ownerTitle`、
  选项的 `titleFollows`；候选判据 `isMainSeasonSelectable()` 回到单参 `hasSeasonProfile()`；
- `components/detail/MainSeasonSwitch.vue`：弹层表头改为「简介、日期、类型与状态取自这一季」，
  删除「标题会/不会跟着变」的注解；占位提示补一句「标题不随主季变化」。

## 结果

| 场景                     | 之前             | 现在                     |
| ------------------------ | ---------------- | ------------------------ |
| 切主季到合并成员的第二季 | 标题不变、四项变 | 四项变，标题仍属系列     |
| 编辑系列标题（有主季）   | 写主季标题       | 写系列自身               |
| 只有标题、四项全空的季   | 可当主季         | 不算候选（切了页头不变） |
| 系列标题与季标题同名     | 需要特判去重     | 无需特判，各存各的       |

## 测试

- `test/server/main-season.test.ts`：删标题用例，补「资料源只带四个字段」「只有标题不算资料」；
- `test/web/season-profile.test.ts`：删 `adoptsSeasonTitle` 与 `titleFollows`，
  补「只有标题的季不进列表」；
- `server/test/video.test.ts`：投影用例改为断言「季标题不覆盖系列标题」，
  转发用例改为断言「有主季时标题仍写系列自身」，切换端点的资料前置补成简介。

## 未做

- 存量数据不需要迁移：投影只读派生，删掉特判后同一份配置读出来的标题就是系列自身标题，
  与改造前逐字一致（实库的系列标题本来就等于目录名或用户填的值）。
