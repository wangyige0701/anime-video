# 前端构建改为串行生成声明再类型检查，移除 `npm-run-all2`

- 日期：2026-12-20
- 模块：web
- 类型：修复

## 背景

`web/package.json` 的 `build` 脚本原本用 `npm-run-all2` 并行执行 `type-check`（`vue-tsc --build`）与独立的 Vite 构建脚本（`vite build`）。Vite 的 `unplugin-auto-import` / `unplugin-vue-components` / `unplugin-vue-router` 插件在构建时会重写 `web/auto-imports.d.ts`、`web/components.d.ts`、`web/typed-router.d.ts`（三者都在 `.gitignore` 中），`vue-tsc` 同时读取它们会撞上写了一半的文件。实测报错形如 `components.d.ts(...): error TS1005: ... Unterminated string literal`。

此外全新检出时这三个声明文件不存在，直接 `type-check` 会报 `Cannot find name 'ElMessage'` / `'ref'` 等全局类型缺失；`vite build` 会先生成它们，因此并行时即使不撞竞态也不稳定。

## 目标与取舍

- `build` 改为串行调用独立构建脚本再执行 `type-check`：先由 Vite 完整生成声明文件，再执行类型检查；类型检查失败仍会让整个构建失败。
- 不提交生成声明（继续由 `.gitignore` 忽略），不引入额外生成脚本或新依赖。
- `npm-run-all2` 在仓库内不再有任何使用，通过 `pnpm --filter web remove npm-run-all2` 移除，并同步更新 `pnpm-lock.yaml` 与 `web/package.json`。
- 单独执行 `type-check` 时仍依赖已有的生成声明文件（先跑过 `dev` 或 `build` 即可），该限制与 Vite 插件机制一致，已写入 `web/AGENTS.md` 验证要求。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/package.json` | `build` 改为串行；移除 `npm-run-all2` | 避免声明文件读写竞态并在干净检出下先产出声明 |
| `pnpm-lock.yaml` | 由 pnpm 命令同步移除依赖记录 | 依赖必须通过 pnpm 命令维护 |
| `web/AGENTS.md` | 补充构建串行要求与声明文件依赖说明 | 防止后续改回并行引入同样故障 |

## 行为变化与兼容性

构建命令入口与产物不变，只把两个步骤从并行改为串行。依赖声明与锁文件同步减少 `npm-run-all2` 及其传递包，不影响运行时。

## 验证

- 删除 `web/auto-imports.d.ts`、`web/components.d.ts`、`web/typed-router.d.ts` 后执行 `pnpm --filter web build`：`vite build` 生成三个声明文件，随后 `vue-tsc --build` 通过，退出码 0。
- `pnpm --filter web type-check` 通过。
- `pnpm --filter server build`、`pnpm exec vitest run`（172 个测试文件 / 1646 项）通过。
- `node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs`、`git diff --check` 通过。

## 关联文档

- `web/AGENTS.md`「验证要求」
- `AGENTS.md`「脚本与过滤器」

## 后续修正（2026-12-20）

按最新约定，本记录的串行方案与独立构建脚本已由 `2026-12-20-web-build-direct` 取代：`build` 直接执行 `vite build`，不再执行类型检查，也不再提供单独的构建脚本；`type-check` 仅作为开发排查命令保留。
