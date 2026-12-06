# Bangumi 搜索末页判定：以 total 为准，短页不再提前停

- 日期：2026-12-06
- 模块：server
- 类型：修复
- 涉及模块：server、test

## 背景

复查搜索取数逻辑时发现「不足一页即末页」这个判定过于激进：

```ts
// 修正前
if (data.length < BANGUMI_SEARCH_PAGE_SIZE || (total > 0 && rows.length >= total)) break;
```

`offset` 已经是「页号 × 页大小」的固定步长，一旦某一页被上游少给几条就提前 break，后面的页再也不会请求——用户看到的是「调大页数也没多出候选」，而实际上后面还有结果。上游 `total` 是可靠的（实测与返回条数一致），有它就不该用「短页」这种启发式去猜末页。

## 实现要点

```ts
// 修正后：total 已知以它为准；只有上游不报总数（total = 0）才把短页当末页
if (!data.length || (total > 0 ? rows.length >= total : data.length < BANGUMI_SEARCH_PAGE_SIZE)) break;
```

- 空页永远停（上游 offset 越界时的正常表现）；
- `total > 0`：只认 `rows.length >= total`，某一页偏少就继续按步长翻；
- `total = 0`（上游没给总数）：退回「不足一页即末页」，避免无休止翻页。

正常数据下三条路径的结果与修正前完全一致（`limit=10`、`total=32` 仍是 0 → 10 → 20 → 30+2），变化只发生在上游行为异常的那一侧，是纯收紧。

## 涉及文件

| 文件                                       | 改动                                                     | 原因                                        |
| ------------------------------------------ | -------------------------------------------------------- | ------------------------------------------- |
| `server/src/integrations/bangumi/sync.ts`  | `collectSubjectPages()` 末页判定改为 total 优先          | 短页不等于末页，少取候选比多一次请求更糟    |
| `test/server/bangumi-search-pages.test.ts` | 新增「total 已知时不因某一页返回偏少而提前停」           | 锁住新判定：第一页只给 4 条仍翻到 offset=20 |
| `docs/modules/server/bangumi-sync.md`      | 翻页小节改写成「total 优先、短页只在上游不报总数时使用」 | 结论变化                                    |

## 行为变化与兼容性

- 正常链路（上游按 limit 返回、带 total）行为不变，请求次数与候选数一致。
- 仅当上游某一页少于 `limit` 且 `total` 显示还有更多时，会继续翻页——这正是修正目标。
- 对外接口、页数范围、UI 均不变。

## 验证

- `pnpm exec vitest run test/server/bangumi-search-pages.test.ts`：15 个用例通过（新增 1 个）。
- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- 未验证：真实上游出现「中间页偏少」的场景（正常调用下不会发生，无法构造）。

## 关联文档

- `docs/modules/server/bangumi-sync.md`「搜索范围（按次配置）」；
- `docs/changes/server/2026-12-06-bangumi-search-limit-stride.md`（上一轮的步长与 limit 约定）。
