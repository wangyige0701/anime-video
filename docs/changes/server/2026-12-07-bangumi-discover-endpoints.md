# P7a：Bangumi 独立检索与条目详情

## 背景

P7（新建系列 / 新建季）的抽屉需要「按关键词或季度搜条目、按 id 取详情」，但现有的三个同步端点都以**已存在的系列**为作用域：新建时还没有 seriesId，新建季时目录还没被扫描到，套不进去。设计 `03` 3.4 因此要求新增两个只读端点。

## 改动

### 1. 检索能力下沉到 client

`server/src/integrations/bangumi/client.ts`：

- 新增 `searchSubjectPage(query, offset)`，`query = { keyword?, airDate?, sort? }`；旧的 `searchSubjects(keyword, offset)` 变成它的薄封装，同步流程行为不变。
- 缓存键改用 `searchQuerySignature(query)`（关键词 + 区间 + 排序），保证「当季」与「关键词」不会互相命中。
- 关键词为空时**不传 `keyword` 字段**（传空串会被上游当成搜空关键词、返回全站随机结果）。

**`air_date` 必须写成字符串数组**：`[">=2026-10-01", "<2027-01-01"]`。设计 `03` 3.4 写的对象形式 `{ ">=": ..., "<": ... }` 会被上游拒绝（`Unmarshal type error: expected=[]string, got=object`）。这一点用真实请求核对过，模块文档与 `server/AGENTS.md` 都按真实语法记录。

### 2. 编排层 `discover.ts`

| 函数                   | 行为                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| `searchCandidates()`   | 关键词与季度至少一个；串行翻页（1–5 页），末页优先按上游 `total` 判断；跨页按 id 去重保序 |
| `toCandidateView()`    | `cover` 取 `images.grid`、`tags` 前 8 个、`rating`/`collection` 取数值                    |
| `readSubjectDetails()` | 条目间并发（`bangumi.concurrency`），**不存在的条目跳过**而不是整批失败，上限 20 个       |

实测搜索结果本身带 `images` 与 `tags`（`.cache/bangumi-raw/search.*.json`），所以列表不需要为封面再逐条请求详情。

### 3. 两个端点

`controller/BangumiDiscoverController.ts`（挂在 `/data`，继承 `localOnly`）：

- `POST /data/bangumi/search`：`{ keyword?, airDate?: { from, to }, sort?, searchPages? }`，检索前 `rateLimiter.consume('bangumiSearch')`（新增动作，10 分钟 40 次——抽屉首屏与翻页都要发）。
- `POST /data/bangumi/subjects`：`{ subjectIds }`（≤20）。

参数模式在 `src/schema/bangumi-discover.ts`：两者都空 → 400「关键词与季度至少填一个」、日期形状必须是 `YYYY-MM-DD`、页数 1–5。

## 验证

- `tsc` 通过；全量 **118 文件 1064 例**通过（新增 `test/server/bangumi-discover.test.ts` 12 例、`bangumi-search-client.test.ts` 补 3 例）。
- 真实上游联调（开发库，只读，未写任何数据）：
    - `{"keyword":"葬送的芙莉莲"}` → 5 条候选，`cover` 为 `lain.bgm.tv/r/100/...`、`tags` 截断正常、`summary` 保留换行；
    - `{"airDate":{"from":"2026-10-01","to":"2027-01-01"},"sort":"heat"}` → 10 条当季动画（`2026-10-03 学生会也有洞！` 等），证明区间语义与排序都对；
    - `{"subjectIds":[400602, 99999999]}` → 返回 1 条（不存在的条目被跳过）。
- 参数校验冒烟：`{}` → 400「关键词与季度至少填一个」；`airDate.from = "2026/10/01"` → 400「日期格式应为 YYYY-MM-DD」。

## 未包含

前端创建抽屉（`components/library/CreateEntryDrawer.vue`）与创建接口本身（`POST /data/library/series|season`）在 P7b / P7c；本批只交付它们的数据来源。
