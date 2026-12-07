# Bangumi 独立检索

创建系列 / 新建季的抽屉数据源。与同步三段接口的区别是**没有作用域**：新建时还没有系列，新建季时目录还没被扫描到，套不进 `match / preview / apply`。两个端点都只读——不建目录、不写库、不触发扫描，因此抽屉可以反复查询。

| 方法 | 路径                     | 入参                                                                  | 返回                                                                   |
| ---- | ------------------------ | --------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| POST | `/data/bangumi/search`   | `{ keyword?, airDate?: { from, to }, sort?, searchPages?, offset? }` | `{ candidates: BangumiCandidateView[], hasMore, nextOffset }`           |
| POST | `/data/bangumi/subjects` | `{ subjectIds }`（≤20）                                               | `BangumiSubjectDetail[]`                                              |

代码：

| 文件                                      | 职责                                                          |
| ----------------------------------------- | ------------------------------------------------------------- |
| `controller/BangumiDiscoverController.ts` | 两个路由 + 检索限流（`rateLimiter.consume('bangumiSearch')`） |
| `src/schema/bangumi-discover.ts`          | 入参约束（关键词/季度至少一个、日期形状、页数与条目上限）     |
| `src/integrations/bangumi/discover.ts`    | 翻页去重、字段映射、批量取详情                                |
| `src/integrations/bangumi/client.ts`      | `searchSubjectPage(query, offset)`：带日期与排序的检索        |

## 检索

- **关键词与季度至少给一个**：两者都空等于「搜全站」，不是任何入口该做的事，直接 400。
- **翻页**：单页固定 10 条（`BANGUMI_SEARCH_PAGE_SIZE`），页数由 `searchPages` 给（1–5），起点由 `offset` 给（默认 0，上限 `BANGUMI_SEARCH_OFFSET_MAX`=500），串行翻页；末页判定优先用上游 `total`，拿不到时按「不足一页」处理。跨页按 id 去重保序（同一个条目可能同时命中中文名与日文名）。
- **「加载更多」的契约**：`offset` 是**条数**不是页号；`nextOffset` 由「起点 + 本页实际读到的条数」推进，不是「页数 × 页大小」——去重会让两者脱钩，照页大小推进会跳过条目（表现为翻页后莫名少几部）。`hasMore` 只在「本页满页且没到 `total`」时为真。
- **末页判定只信 `total`**：`total` 存在时按它算，不存在才看「不足一页」。不要额外加「不足一页就停」——上游偶尔给不满页，那样会在还有余量时提前收尾。
- **季度新番**：只给 `airDate` + `sort: 'heat'`，不接 legacy `/calendar`。季度区间由前端算，上界用开区间（`< 下季度第一天`），避免与下季度首日重复。
- **`air_date` 的写法是字符串数组**，不是对象：

    ```jsonc
    // 正确
    { "filter": { "type": [2], "air_date": [">=2026-10-01", "<2027-01-01"] }, "sort": "heat" }
    // 错误（上游 400：Unmarshal type error: expected=[]string, got=object）
    { "filter": { "type": [2], "air_date": { ">=": "2026-10-01", "<": "2027-01-01" } } }
    ```

    设计 `03` 3.4 里的对象写法与实际 API 不符，以本文件为准（已用真实请求核对）。

- **关键词为空时不传 `keyword` 字段**：传空串会被上游当成「搜空关键词」，返回全站随机结果。
- **缓存**：复用 `search-cache.ts`（10 分钟 / 200 条），键里带查询条件签名（关键词、区间、排序），保证「当季」与「关键词」不会互相命中。
- **失败语义**沿用同步：上游不可达 502/504、未配置 503，由 `client.ts` 统一抛，接口层不另写文案。

## 候选字段

`BangumiCandidateView` 只保留界面要显示、确认页会写进库的内容：

| 字段         | 来源                  | 说明                                 |
| ------------ | --------------------- | ------------------------------------ |
| `cover`      | `images.grid`         | 列表缩略图；没有封面时为空串         |
| `tags`       | `tags[].name` 前 8 个 | 给人看的提示，类型推断走 `meta_tags` |
| `rating`     | `rating.score`        | 没有评分时为 `null`                  |
| `collection` | `collection.collect`  | 同名作品里判断热度                   |

实测搜索结果**自带** `images` 与 `tags`（`.cache/bangumi-raw/search.*.json` 可对照），因此列表不需要为了封面再逐条请求详情。

## 条目详情

`POST /data/bangumi/subjects` 供确认页展示简介、封面各尺寸与标签：条目之间并发（上限取设置里的 `bangumi.concurrency`），单个条目内部不并发。**不存在的条目跳过而不是整批失败**——用户在抽屉里选中的可能是已被删除的条目，少一条也要能继续创建，由调用方按「返回数 < 请求数」提示。
