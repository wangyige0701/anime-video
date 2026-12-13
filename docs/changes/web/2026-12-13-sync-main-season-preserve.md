# 同步确认页保留已有主季

- 日期：2026-12-13
- 模块：web
- 类型：修复

## 背景

系列已有主季为第二季时，确认页没有手动改选仍取候选第一季。若同时提交其他同步内容，主季也会被意外改写。

## 目标与取舍

保留已有主季；只有此前没有主季时才默认第一季。选择逻辑抽成纯函数，供确认页与测试共用。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/utils/bangumiSync.ts` | 增加主季选值函数 | 统一手动选择、已有值与默认值的优先级 |
| `web/src/components/detail/bangumi-sync/useBangumiSync.ts` | 复用选值函数 | 避免无操作时生成错误的主季写入 |
| `test/web/bangumi-sync.test.ts` | 覆盖四种选值情况 | 防止静默改写回归 |
| `web/AGENTS.md`、`docs/modules/web/bangumi-sync.md` | 修正当前规则 | 使文档与行为一致 |

## 实现要点

有效的手动选择优先；否则保留当前主季，包括本次候选外的历史值；两者都没有时才取第一季。

## 行为变化与兼容性

同步其他字段时不再隐式切换已有主季。接口与存储格式不变。

## 验证

- `pnpm --filter web type-check`：通过。
- `pnpm exec vitest run test/web/bangumi-sync.test.ts`：55 项通过。
- `git diff --check`、`node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs`：通过。
- 全量 `pnpm exec vitest run`：1473 项断言通过，但 `server/test/library-create.test.ts` 在 `afterAll` 清理临时目录时报 `EPERM`，复跑仍失败；不属于本次主季选值路径。
- 未进行浏览器交互验证。

## 关联文档

- `web/AGENTS.md` 的同步确认页约定。
- `docs/modules/web/bangumi-sync.md` 的主季选择规则。
