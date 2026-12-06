# Bangumi 搜索显式传 limit，offset 按页号 × 页大小推进

- 日期：2026-12-06
- 模块：server
- 类型：修复
- 涉及模块：server、shared、test

## 背景

上一版试过「请求不传 `limit`，条数走上游默认」，方向被否，原因是 `offset` 与 `limit` 是绑定的：

- 翻页步长必须等于请求里的 `limit`。条数交给上游默认值，页大小就不在自己手上，上游哪天改默认值，`offset` 的步长、以及界面上「每页 N 条 × M 页」的承诺一起漂移。
- 想让页数限制受自己管控，`limit` 就必须由本项目显式传给上游。

同时确认过「改成自定义 `limit` 替代分页」不成立：实测上游搜索单次上限 20（传 30/50 都只回 20），一次请求取不到 30 条，超过 20 仍然只能靠 `offset` 翻页。所以最终形态是：**固定 `limit = 10` + 用户调页数（1–5）**。

先 `git reset --hard eac82be` 撤掉上一轮「不传 limit」的两个提交，再在此基础上改步长算法。

## 实现要点

**请求路径**（`server/src/integrations/bangumi/client.ts`）：`buildSearchPath(offset)` 恒带两个参数，

```
POST /v0/search/subjects?limit=10&offset=20
```

`limit` 取 `BANGUMI_SEARCH_PAGE_SIZE`，`offset` 由调用方按页号算。两者都放 query —— 放 body 会被上游忽略、永远返回第一页（已用真实接口核对）。

**翻页步长**（`server/src/integrations/bangumi/sync.ts`）：`collectSubjectPages()` 的 `offset` 改成 `页号 × BANGUMI_SEARCH_PAGE_SIZE`，不再用「上一页返回了多少条」累加：

```ts
for (let page = 0; page < pageCount; page++) {
	const { data, total } = await fetchPage(keyword, page * BANGUMI_SEARCH_PAGE_SIZE);
	rows.push(...data);
	if (data.length < BANGUMI_SEARCH_PAGE_SIZE || (total > 0 && rows.length >= total)) break;
}
```

- 上游多给或少给一条都不影响下一页的位置——步长与 `limit` 一致；
- 停止条件从「空页」细化成「不足一页」：短页即末页，不再多发一次必然为空的请求；
- 原来那个叫 `limit` 的局部变量改名 `pageCount`，避免被误读成上游参数。

**共享常量**（`shared/bangumi-search.ts`）：`BANGUMI_SEARCH_PAGE_SIZE = 10` 恢复成真正的请求参数语义，注释写明「必须显式传，不能依赖上游默认」以及为什么（步长绑定、token 基线）。

## 涉及文件

| 文件                                                      | 改动                                                                   | 原因                                       |
| --------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------ |
| `server/src/integrations/bangumi/client.ts`               | 新增 `buildSearchPath(offset)`，恒带 `limit` + `offset`                | 页大小由本项目管控，也便于单测断言参数形状 |
| `server/src/integrations/bangumi/sync.ts`                 | `offset = 页号 × 页大小`；停止条件改「不足一页」；变量改名 `pageCount` | 步长与 `limit` 绑定，不再依赖返回条数      |
| `shared/bangumi-search.ts`                                | 常量注释恢复「请求参数」语义并写明不能依赖上游默认                     | 防止再被当成纯文案常量                     |
| `test/server/bangumi-search-pages.test.ts`                | 新增 `buildSearchPath` 断言；新增「offset 按页号推进」用例             | 锁住参数形状与步长                         |
| `docs/modules/server/bangumi-sync.md`、`server/AGENTS.md` | 请求形态、步长算法与理由同步                                           | 结论变化                                   |

## 行为变化与兼容性

- 第一页请求从「无 query」变成 `?limit=10&offset=0`，语义等价（10 条），不再依赖上游默认值。
- 页数范围（1–5）、默认 1、`searchPages` 字段、UI 文案全部不变；候选仍是 10 条/页、最多 50 条。
- 没有持久化数据变化，不需要迁移。

## 验证

- `pnpm exec vitest run test/server/bangumi-search-pages.test.ts`：14 个用例通过（其中 `buildSearchPath` 2 个、`collectSubjectPages` 7 个，含新增的「offset 按页号 × 页大小推进」与「不足一页即停」）。
- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- 真实接口核对（本机代理直连 `api.bgm.tv`，关键词「进击的巨人」）：`?limit=10&offset=0` 返回 10 条、`?limit=10&offset=10` 返回 10 条，两页 id 零重叠，响应体 `limit` 均为 10。
- 未验证：浏览器里完整走一次「匹配 → 预览」对比 token 账单；服务端未启动，翻页正确性由单测（假上游）和上面的直接请求覆盖。

## 关联文档

- `server/AGENTS.md`「Bangumi 同步」章节；
- `docs/modules/server/bangumi-sync.md`「搜索范围（按次配置）」；
- 前一条记录 `server/2026-12-06-bangumi-search-page-size.md`。
