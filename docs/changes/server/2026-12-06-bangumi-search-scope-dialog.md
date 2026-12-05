# 同步面板：按次配置 Bangumi 搜索页数

## 背景

Bangumi 搜索按页返回，每页 20 条。之前每个关键词固定只搜一页，遇到同名作品多、中文译名与 Bangumi 条目名差得远的情况，真正想要的条目排在第二页之后就永远搜不到，表现为「搜索无结果」或候选里没有正确条目。

上一轮把这个开关放进了**全局设置页**（`bangumi.searchPages`），方向错了：候选规模取决于这一次要同步的名字有多少同名作品，同一个用户对不同系列的需求并不一样，做成全局值既不方便也会沉淀成长期默认。已回滚那版改动，改为**同步对话框内的按次参数**。

## 交互

步骤条下方、只在第一步显示一行「搜索范围」：`el-select` 选 1–5 页，右侧说明「每页 20 条，页数越多候选越全，检索也越慢」。

- 打开面板、还没点「开始同步」时就能改，符合「先决定查多少再搜」；
- 匹配完成后控件仍然在，改动后点页脚「重新匹配」即按新页数重查；
- 匹配成功后提示换成「已取回 N 条候选」，让用户确认调整是否生效；
- 第二步「确认变更」与搜索无关，控件不显示。
- 同步入口本身只在电脑端提供（`usePcOnly()`），这里不做移动端布局，行内容按单行排：空间不够时只让提示文字自己换行。

## 实现

**共享常量**（`shared/bangumi-search.ts`）：单页 20 条、页数 1–5、默认 1，以及 `normalizeBangumiSearchPages()`。前端控件的 min/max 与后端校验引用同一组值。

**客户端**（`bangumi/client.ts`）：

```ts
POST /v0/search/subjects?limit=20&offset=40
body: { keyword, filter: { type: [2] } }
```

分页参数必须拼在 **query** 上——放 body 会被上游忽略，永远返回第一页（用真实接口核对过）。`searchSubjects(keyword, offset)` 现在返回 `{ data, total }`；失败仍是空页。

**编排层**（`bangumi/sync.ts`）：

- `collectSubjectPages(keyword, pages)` 对单个关键词串行翻页（下一页的 offset 依赖上一页条数），空页、已取满 `total`、页数用完即停；
- `searchCandidates(keywords, pages)` 关键词之间仍按 `bangumi.concurrency` 并发；
- `runMatch(..., searchPages)` 把页数一路传到搜索层。

**接口**：`match` 请求体新增可选 `searchPages`（zod 校验 1–5），控制器归一化后传入并写进日志（`searchPages` 字段，候选数异常时能区分「用户只查了一页」和「上游结果变了」）。`preview` / `apply` 不需要。

**前端**：`api/bangumi.ts` 的 `matchBangumi(seriesId, { hint, searchPages })`；`useBangumiSync` 持有 `searchPages`，每次 `loadMatch()` 随请求发出。

## 一个坑：不要禁用这个下拉

最初给 `el-select` 绑了 `:disabled="status.matching"`，结果请求结束、恢复可用后，点主体区域**打不开**下拉，只有点右侧箭头才行。原因是 Element Plus 在 disabled → enabled 切换后触发器的状态没恢复。搜索页数只影响下一次请求，飞行中修改没有副作用，所以干脆不禁用。

## 验证

- 单测 10 个：默认一页、按 offset 串行翻页、取满 `total` 提前停、上游不报总数时靠空页停、无结果只请求一次；页数归一化（0→1、99→5、2.8→2、NaN→1、字符串→1）；schema 拒绝 0 / 6 / 2.5。
- 假 Bangumi 服务（本地 3099）：请求为 `?limit=20&offset=0` 与 `?limit=20&offset=20`，body 只有 `keyword/filter`；`total=45`、2 页取回 40 条。
- 真实媒体库 + Edge 实测：面板打开默认「1 页」；改 3 页后「开始同步」发出的 body 是 `{"searchPages":3}`；失败后改 2 页点「重新匹配」，第二次 body 是 `{"searchPages":2}`。
- `tsc`、`vue-tsc`、`check-vue-tags`、全量用例、`git diff --check` 通过。

## 未验证

本机没有配置 Bangumi 与模型，端到端只验证到「请求参数正确发出」，没有跑通真实的搜索命中与 AI 映射；真实的「多加两页就能搜到」需要在有 Bangumi 网络与模型的环境里确认。
