# 同步面板：按次配置 Bangumi 搜索页数

## 背景

Bangumi 搜索按页返回，每页 20 条。之前每个关键词固定只搜一页，遇到同名作品多、中文译名与 Bangumi 条目名差得远的情况，真正想要的条目排在第二页之后就永远搜不到，表现为「搜索无结果」或候选里没有正确条目。

上一轮把这个开关放进了**全局设置页**（`bangumi.searchPages`），方向错了：候选规模取决于这一次要同步的名字有多少同名作品，同一个用户对不同系列的需求并不一样，做成全局值既不方便也会沉淀成长期默认。已回滚那版改动，改为**同步对话框内的按次参数**。

## 交互

第一版是步骤条下方整行表单（标签 + `el-select` + 长提示），太显眼——它只是一次性的可选参数，却和「匹配季与条目」抢视线。改成一个 `SearchScope.vue`，**只做一行小字 + 弹出层**：

- 说明页：右对齐一行「搜索范围 N 页 ▾」，字号 12px、色阶 `l-6`，与「补充说明（可选）」同级；
- 匹配页：通过 `SyncHint` 的 `#extra` 插槽放在「补充说明（可选）」**同一行右端**；
- 补充说明展开后，入口仍在头部行末（与收起态同一坐标），**textarea 占满整行宽度**；「收起」移到输入框下方右侧，避免挤动触发器；
- 点开是 236px 窄浮层：标题「每个关键词查询页数」、1–5 五个等宽方块、底部状态说明；
- **选中即生效并收起**：没有「确定」，触发按钮文案同步变成「搜索范围 3 页」；
- **说明随状态变化**：未匹配「每页 20 条，最多 100 条候选」；匹配后「已取回 N 条候选；改动在重新匹配时生效」；检索中「检索中；改动在重新匹配时生效」——不让人误以为改页数会立刻重搜；
- **关闭**：点击外部、再点触发按钮、Esc（触发器与浮层内都绑 `@keydown.esc`）；
- 第二步「确认变更」与搜索无关，入口不显示；
- 同步入口本身只在电脑端提供（`usePcOnly()`），不做移动端布局。

> 中间试过在展开态把 1–5 方块做成常驻面板放在输入框右侧，会压缩说明的输入宽度，已弃用；「不占空间」是这条交互的硬约束。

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

## 两个实现细节

**浮层要自己上深色。** `el-popover` 挂在 `body` 上，抓不到对话框的 Element 变量映射，默认按亮色主题取 `--el-bg-color-overlay`（白底）。深色主题下必须显式覆盖 `--el-popper-bg-color-light`、`--el-popover-bg-color`、描边与阴影，否则会在紫色对话框上弹出一个白块。

**不要给入口绑 `:disabled`。** 早期用 `el-select` 时绑过 `:disabled="status.matching"`，请求结束、恢复可用后点主体区域打不开（只有箭头有效），是 Element 在 disabled → enabled 切换后触发器状态没恢复。现在是原生 `button`，而且搜索页数只影响下一次请求，飞行中修改没有副作用，所以不禁用。

## 验证

- 单测 10 个：默认一页、按 offset 串行翻页、取满 `total` 提前停、上游不报总数时靠空页停、无结果只请求一次；页数归一化（0→1、99→5、2.8→2、NaN→1、字符串→1）；schema 拒绝 0 / 6 / 2.5。
- 假 Bangumi 服务（本地 3099）：请求为 `?limit=20&offset=0` 与 `?limit=20&offset=20`，body 只有 `keyword/filter`；`total=45`、2 页取回 40 条。
- 真实媒体库 + Edge 实测：收起态「补充说明（可选）」与「搜索范围 1 页」同一行（head 24px）；展开态头部为「补充说明 / 提示语 / 搜索范围」，textarea 宽 818px = 容器宽 818px（占比 1.0），没有右侧占位；收起/展开/再收起三个状态下触发器坐标完全一致（x 1039、right 1129、top 177，delta 0/0）；「收起」在输入框下方右侧；浮层底色 `rgb(74,58,153)`（主题 `d-5`）、选中项 `rgb(123,97,255)`（`primary`），五个选项 1–5；选中 3 后浮层收起、按钮文案变「3 页」。
- 同一次实测中匹配成功：3 页配置只取回 60 条候选（3 个关键词各 20 条，后续页为空即停），浮层说明变为「本次已取回 60 条候选；改动在重新匹配时生效」，季映射消耗 1525 tokens；改 2 页点「重新匹配」，第二次 body 是 `{"searchPages":2}`。
- Esc：浮层打开时按 Esc 能关闭（`escClosed: true`）。
- `tsc`、`vue-tsc`、`check-vue-tags`、全量用例、`git diff --check` 通过。

## 未验证

「多加两页就能搜到第一页没有的目标」这个业务效果没验证：本机这次匹配只用到第一页（后续页为空），没有遇到需要翻页才命中的系列。翻页逻辑本身由假上游（total=45）覆盖。
