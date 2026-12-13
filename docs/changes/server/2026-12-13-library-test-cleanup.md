# 库创建测试在 Windows 下可靠清理临时目录

- 日期：2026-12-13
- 模块：server
- 类型：修复

## 背景

`library-create.test.ts` 的 37 个断言均通过，但 `afterAll` 并行删除多个刚写入的临时库目录时，多次在 Windows 上报 `EPERM`，导致发布前全量测试失败。

## 目标与取舍

保持测试内容不变，逐个删除本测试创建的目录，并让 `fs.rm` 对短暂文件占用做有限重试。持续的权限错误仍会让测试失败。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server/test/library-create.test.ts` | 顺序清理，最多重试 5 次 | 避免并行清理及短暂占用造成的收尾失败 |

## 行为变化与兼容性

仅影响测试临时目录清理，不改变生产逻辑、接口或数据格式。

## 验证

- `pnpm exec tsc --noEmit -p server/tsconfig.json --skipLibCheck`：通过。
- `pnpm exec vitest run server/test/library-create.test.ts --maxWorkers 2`：37 项通过。
- `pnpm exec vitest run --maxWorkers 2`：153 个文件、1473 项通过。
- `git diff --check -- server`、`node scripts/check-undefined.mjs`：通过。

## 关联文档

- 已核对 `server/AGENTS.md` 的验证要求，无需修改当前约定。
