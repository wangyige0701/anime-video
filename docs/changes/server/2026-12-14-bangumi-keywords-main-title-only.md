# Bangumi 检索关键词默认只保留主系列标题

## 背景

界面上一项都没勾，检索进度却显示「正在查询 2 个关键词」。排查后确认与合并组无关，是两个独立来源各多带了一个词：

1. **关键词构造函数把目录名也算进去了**：`buildKeywords()` 原来是 `[系列标题, 系列目录名, ...额外标题]`。
   系列标题与目录名只要不完全一致（本地库 36 个系列里超过一半只差一个 `！`、`。`、全角`～`
   或缩写），默认就会搜两个词。合并成员标题**没有**被默认加入，`resolveSearchKeywords()`
   只对用户勾选的项与真实成员标题求交集，空勾选时交集为空。
2. **季级接口硬塞了季标题与季目录名**：`BangumiController.seasonMatch()` 调 `runMatch()` 时传
   `extraTitles = [local.title, local.path]` 且 `memberKeywords: [local.title, local.path]`，
   与「季级不接收成员关键词」的注释直接矛盾。季目录名多半是 `正片` 这种结构名，实测某季的
   两个关键词就是「系列标题」+「正片」，而季面板上根本没有可勾选的地方。

## 改动

- `resolveSearchKeywords(seriesTitle, seriesName, ...)`：默认关键词只有**主系列标题**，标题为空
  才退回目录名（解析阶段标题已回填成目录名，这层是兜底）。
- `buildKeywords(seriesTitle, extraTitles)`：去掉 `seriesName` 位置参数，目录名不再参与。
- `seasonMatch()`：`runMatch(..., [], { ... })`，不再传季标题 / 季目录名，也不再传 `memberKeywords`。
- 合并成员与本地季标题仍按 `memberKeywords` 逐个勾选加入，勾一个才多一个关键词。

默认 1 个词意味着请求数 = 页数；标题搜不到时用户可以用「自定义关键词」补目录名或别的写法
（例如标题被改成了中文译名、目录还是日文原名的情况）。

## 验证

- `resolveSearchKeywords()` 用真实名称跑：不勾选时只有 `['孤独摇滚！']`、`['乱世千金…华丽无双录']`；
  勾选一个成员后才是两个词。
- `test/server` 全量 67 文件 / 649 例通过（新增「标题为空时退回目录名」一例，原「标题与目录名都参与」改为断言目录名不参与）。
- `tsc -p server/tsconfig.build.json --noEmit`、`oxfmt` 通过。

## 文档

`server/AGENTS.md`、`docs/modules/server/bangumi-sync.md`（季级 match 行 + 关键词默认口径）、
`docs/modules/web/bangumi-sync.md`（候选池构成）、`web/AGENTS.md`（成员关键词默认不勾）。
