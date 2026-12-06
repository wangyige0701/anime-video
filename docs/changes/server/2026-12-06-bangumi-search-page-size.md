# Bangumi 搜索单页回到上游默认 10 条，取消候选翻倍

- 日期：2026-12-06
- 模块：server
- 类型：修复
- 涉及模块：shared、web、server

## 背景

上一版做「搜索范围（每个关键词查几页）」时把单页条数定成 **20**，理由写的是「复刻原先每关键词最多 20 个候选的历史行为」。这个理由是错的，代价是默认配置下每次匹配的候选与提示词体积直接翻倍，表现为匹配耗时和 token 明显增加。

真实的历史行为要在旧代码里看：

```ts
// 改动前 server/src/integrations/bangumi/client.ts
export async function searchSubjects(keyword: string, limit = 20) {
	const { url } = endpoint('/v0/search/subjects');   // 请求里没有 limit/offset
	...
	return (response.data.data ?? []).slice(0, limit);
}
```

`limit = 20` 只是**客户端切片上限**，请求本身从未带过 `limit`，所以每关键词实际候选数 = 上游不传 `limit` 时的默认值。用真实接口核对后这个默认值是 **10**（响应体自带 `"limit":10`），不是 20。

## 实测（真实 `api.bgm.tv`，经本机代理直连）

| 请求 | 返回条数 | 响应体字段 |
| --- | --- | --- |
| `/v0/search/subjects`（不带 limit，即改动前的行为） | **10** | `"limit":10,"offset":0` |
| `?limit=10&offset=0` | 10 | `"limit":10` |
| `?limit=20&offset=0` | 20 | `"limit":20` |
| `?limit=50&offset=0` | **20** | `"limit":20` |

最后一行顺带纠正了模块文档里「上游 limit 上限是 50」的错误说法：**搜索接口单次上限实测是 20**，传 50 也只回 20 条（多出来的 `offset` 才有意义）。

候选行本身的体积（`keyword=进击的巨人`、`filter.type=[2]`，按 `[id, name, name_cn, date, eps]` 紧凑序列化）：

- 10 条：554 字符；
- 20 条：1275 字符；
- 差值 721 字符，多出来的那 10 条是剧场版、Q 版剧场、总篇集这类长尾，对「本地季 → 条目」的判断基本无用。

一次匹配有 1–3 个关键词（系列标题、目录名、被合并成员标题），都命中时多付 **1000–2000 字符**的输入。

## 其它排查结论（没有发现第二处放大）

- **请求数没变**：`pages = 1` 时 `collectSubjectPages()` 只发一次请求（空页/取满 `total`/页数用完三个停止条件在 1 页时都不触发第二次），与改动前一致，没有多余翻页。
- **搜索接口本身没有因为 `limit` 变大而系统性变慢**：同一关键词连续请求，`limit=10` 与 `limit=20` 的耗时都在 2–11s 之间横跳（代理与上游抖动主导），不存在「20 条慢一倍」的稳定差异。耗时增长主要来自提示词变长后的模型请求。
- **只有匹配这一步受影响**：`preview` / `apply` 不接收页数；`prompts.ts` 的 payload 结构与 system 文本未变（`hint` 相关规则仍只在填了说明时追加）；没有新增模型调用或额外检索。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `shared/bangumi-search.ts` | `BANGUMI_SEARCH_PAGE_SIZE` 20 → 10，注释改写 | 一页必须等于历史行为，页数是「在此之上追加」 |
| `server/src/integrations/bangumi/sync.ts` | `collectSubjectPages()` 注释里的「不满 20 条」改为「不满一页的条数」 | 注释不再硬编码条数 |
| `test/server/bangumi-search-pages.test.ts` | 假上游尺寸改用常量；新增单页条数红线段言 | 断言不再写死 20，且防止有人再把默认放大 |
| `docs/modules/server/bangumi-sync.md` | 单页 10 条、query 示例 `limit=10&offset=30`、纠正上限说法 | 事实更新 |
| `docs/modules/web/bangumi-sync.md` | 浮层说明文案「每页 10 条，最多 50 条候选」 | 同上 |
| `server/AGENTS.md` | 单页条数约定改写，注明上游默认 10 / 上限 20 | 约定更新 |

## 行为变化与兼容性

- 默认「搜索范围 1 页」= 每关键词 10 条候选，与加这个功能之前完全一致；提示词体积回到旧基线。
- 页数上限仍是 1–5，候选规模 10–50 条（此前文档写的是 20–100 条，与实际能力不符）。
- 接口形态不变：仍然是 `searchPages` 可选、`limit` 拼在 query 上；不需要迁移任何已保存的数据（页数不落盘）。
- 前端文案由共享常量推导（`SearchScope.vue`），无需单独改数字。

## 验证

- `pnpm exec vitest run test/server/bangumi-search-pages.test.ts`：11 个用例通过（新增「一页等于上游默认 10 条、且不超过 20」的守卫）。
- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck`、`pnpm --filter web type-check` 通过。
- 真实接口对比见上表（本机代理直连 `api.bgm.tv`，未落库、未调用模型）。
- 未验证：完整一次「匹配 + 预览」的 token 账单对比——本机设置里的 Bangumi 与 AI 都能连通，但没有跑完整链路，改动前后差值与实测字符差一致，按字符估算即可。

## 关联文档

- `server/AGENTS.md`「Bangumi 同步」章节；
- `docs/modules/server/bangumi-sync.md`「搜索范围（按次配置）」；
- `docs/modules/web/bangumi-sync.md`「搜索范围」交互小节；
- 前一条记录 `server/2026-12-06-bangumi-search-scope-dialog.md`（文末有后续修正）。
