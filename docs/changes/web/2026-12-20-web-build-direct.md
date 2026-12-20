# 前端 `build` 直接执行 `vite build`，类型检查独立为开发排查命令

- 日期：2026-12-20
- 模块：web
- 类型：优化

## 背景

上一记录 `2026-12-20-web-build-sequential` 为规避 `run-p` 并行时 `vue-tsc` 与 Vite 插件读写生成声明文件的竞态，把 `build` 改为串行 `build-only && type-check`，并保留了 `build-only` 脚本。按当前约定，构建本身不需要类型检查：`type-check` 只是开发排查用的独立命令，不应作为构建门禁，`build-only` 这一中间脚本也不再需要。

## 目标与取舍

- `web/package.json` 的 `build` 直接执行 `vite build`，不执行 `vue-tsc`，构建失败与否只看 Vite 构建结果。
- 删除 `build-only` 脚本，原文档中的构建命令统一改为 `pnpm --filter web build`。
- 保留 `type-check`（`vue-tsc --build`）作为开发排查命令；类型检查仍需在 `dev` / `build` 生成 `auto-imports.d.ts`、`components.d.ts`、`typed-router.d.ts` 之后执行。
- 撤销上一记录的串行 `build` 方案；不再需要 `npm-run-all2`（已在上一提交移除）。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/package.json` | `build` 改为 `vite build`，删除 `build-only` 脚本 | 构建直接执行 Vite，类型检查不参与构建 |
| `web/AGENTS.md` | 更新验证要求：`type-check` 仅开发排查，`build` 直接 `vite build` | 与脚本语义一致 |
| `docs/modules/web/bangumi-sync.md`、`docs/modules/web/element-theme.md` | 验证命令 `build-only` 改为 `build` | 删除脚本后避免文档引用失效 |

## 行为变化与兼容性

- `pnpm --filter web build` / `pnpm web build` 仍输出 `web/dist` 构建产物，但不再在构建末尾执行类型检查，因此类型错误不会阻断构建。
- `pnpm --filter web build-only` 不再存在，需要构建统一使用 `build`。
- `pnpm --filter web type-check` 行为不变。

## 验证

- `pnpm --filter web build`：通过（`vite build` 产物生成正常）。
- `pnpm --filter web type-check`：通过。
- `pnpm exec vitest run`：172 个测试文件、1646 项通过。
- `node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs`、`git diff --check` 通过。

## 关联文档

- `web/AGENTS.md`「验证要求」
- `docs/modules/web/bangumi-sync.md`、`docs/modules/web/element-theme.md`
- 前序记录：`docs/changes/web/2026-12-20-web-build-sequential.md`
