# 回收站删除：显式空数组不再等于「清空该根」

## 背景

`deleteTrash()` 原来按 `names?.length` 决定删除范围：**缺省与空数组**都落到 `readTrashNames()`，
也就是「清空这个根」。调用方从勾选集合里筛文件名，筛空时会传 `[]`——参数看起来只表示
「没有选中项」，实际会把整个 `.trash/episodes` 的旧片源删光。

当前前端不会传空数组（没有选中时走的是「清空」按钮，按根分批的每批也非空），
但这是接口层的危险语义：一个将来「勾选被过滤空」的调用方就能触发不可恢复的删除。

## 改动

- `server/src/library/trash.ts`：改用 `isUndefined(names)` 判断。
    - `undefined`（查询串里没有 `names`）= 清空该根，目录与隐藏属性保留；
    - `[]`（显式空数组）= 一个都不删，返回 `{ deleted: 0, freed: 0 }`。
- `server/src/schema/library-trash.ts` 与 `LibraryController` 的注释同步这条语义。
- `test/server/library-trash.test.ts` 新增「显式空数组是一个都不删」：写两个文件，
  传 `[]`，断言两个都还在。

## 验证

- `pnpm exec vitest run test/server/library-trash.test.ts`：11 例通过。
- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- `node scripts/check-undefined.mjs`：586 个文件 0 问题。

## 边界

`web/src/api/library.ts` 的 `deleteLibraryTrash(root, [])` **不会**把 `names` 放进查询串
（`URLSearchParams` 只 append 有值的项），所以请求在服务端看起来仍是「缺省 = 清空」。
这条改动防的是服务端被误用；「不删任何东西」的调用方应该根本不发请求，而不是发空数组。
