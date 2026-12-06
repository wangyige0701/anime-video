# Bangumi 搜索页临时缓存，重复查询不再发请求

- 日期：2026-12-06
- 模块：server
- 类型：优化
- 涉及模块：server

## 背景

按页搜索天然会重复：把 3 页调成 2 页再点「重新匹配」、同一部作品连点两次匹配、几个系列刚好同名的关键词，`关键词 × offset` 的请求大量重合。上游单次实测 2–11s，重复请求既拖时间又占配额。

## 实现要点

新增 `server/src/integrations/bangumi/search-cache.ts`，在 `searchSubjects()` 里做一层透明缓存：

- **键 = 完整 URL + 关键词**（`searchCacheKey()`）。URL 里已经带地址、`limit`、`offset`，所以改接口地址、改单页条数都会自然落到新键上，不会读到旧尺寸的页；
- **只缓存 HTTP 200 且有 body 的整页**（`{ data, total }`）；失败、空响应都不进缓存，避免一次抖动把「无结果」钉死十分钟；
- **LRU + TTL**：条目上限 200，命中后挪到队尾；存活 10 分钟（`SEARCH_CACHE_TTL_MS`），过期条目在下一次读取时顺手删除；
- **进程内、不落盘**：重启即失效，不跨用户、不进日志；
- 返回值视为只读：调用方只做 `rows.push(...data)`，不改数组内容。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server/src/integrations/bangumi/search-cache.ts` | 新增缓存模块（键、读写、LRU、TTL、清空） | 复用重复页 |
| `server/src/integrations/bangumi/client.ts` | `searchSubjects()` 先查缓存，成功页写回 | 调用方无感，翻页逻辑不变 |
| `test/server/bangumi-search-cache.test.ts` | 新增 5 例 | 命中、键隔离、过期、LRU、清空 |

## 行为变化与兼容性

- 命中缓存时 `searchSubjects()` 不再发请求，返回结构与原来一致；`collectSubjectPages()`、进度事件、候选去重都不受影响（进度里「已取回」仍按实际返回的条数累加）。
- 换 Bangumi 地址或改单页条数后自动使用新缓存，不需要手动清。
- 内存占用：200 页 × 每页 10 条摘要，量级在几百 KB。

## 验证

- `pnpm exec vitest run test/server/bangumi-search-cache.test.ts`：命中、键隔离、过期即失效、LRU 淘汰最久未用、清空。
- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- 未验证：真实 Bangumi 上「调小页数再匹配」的耗时对比——需要配置与本机服务，逻辑由单测覆盖（键相同即命中）。

## 关联文档

- `docs/modules/server/bangumi-sync.md`「搜索范围（按次配置）」；
- `server/AGENTS.md`「Bangumi 同步」章节。
