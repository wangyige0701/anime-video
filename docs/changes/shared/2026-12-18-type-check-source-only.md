# 类型检查规范：只检查项目内部源码，命令行跳过 node_modules 声明

- 日期：2026-12-18
- 模块：shared
- 类型：文档
- 涉及模块：shared（根规范）、server

## 背景

服务端类型检查 `npx tsc -p server/tsconfig.json --noEmit` 会顺带检查 `node_modules` 中的第三方 `.d.ts`。当前依赖里存在两处与项目源码无关的既有声明冲突：`@types/express-serve-static-core` 的 `Request.body` 与 `JsonValue` 不兼容，以及 `thread-stream` 引用了 `worker_threads` 未导出的 `TransferListItem`。这些第三方声明错误不代表项目内部类型有问题，也不应成为后续类型验证的阻塞项；之前只在变更记录里说明，需要把约定写进长期规范文档。

## 目标与取舍

- 类型检查以项目内部源码（`server/`、`web/`、`shared/`、`types/`、`scripts/` 等）为准，不跑 `node_modules` 里的第三方声明文件。
- 命令行统一带 `--skipLibCheck` 跳过来自 `node_modules` 的 `.d.ts` 检查；`server/tsconfig.json` 与根 `tsconfig.json` 保持不写 `skipLibCheck`，保留项目文件的完整严格检查和编辑器错误提示。
- 明确 Vitest 单测只转译、不执行类型检查，类型验证以 `tsc` / `vue-tsc` 为准。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `AGENTS.md` | 常用验证命令的服务端 `tsc` 加 `--skipLibCheck`；新增「类型检查范围（强制）」章节。 | 在根规范统一说明不检查 `node_modules`、跳过方式与禁止修改 tsconfig 的边界。 |
| `server/AGENTS.md` | 验证要求第 2 条改为 `npx tsc -p server/tsconfig.json --noEmit --skipLibCheck`，并补充只查项目源码的规则与禁止写 `skipLibCheck` 到 tsconfig。 | 服务端开发直接照此执行。 |
| `server/src/logging-internals.md` | 日志链路验证命令的 `tsc` 加 `--skipLibCheck`。 | 该验证命令原写法会输出上述第三方声明错误，与新规范不一致。 |

## 实现要点

- 类型检查命令：
  - `pnpm exec tsc --noEmit -p server/tsconfig.json --skipLibCheck`
  - `pnpm exec tsc --noEmit -p server/tsconfig.build.json --skipLibCheck`
- `pnpm --filter web type-check` 的 Vue 基础配置已自带 `skipLibCheck`，前端无需额外参数。
- `--skipLibCheck` 仅在命令行传入；不得写入根或服务端 `tsconfig.json`，也不得通过降低 `strict`、缩窄 `include` 来消错，项目源码的完整类型检查与编辑器提示必须保留。
- 验证报告区分项目源码错误与 `node_modules` 既有声明错误；只剩后者时视为项目类型通过。

## 行为变化与兼容性

仅修改规范与验证命令说明，不改动任何 tsconfig、构建脚本或业务代码，运行时与接口行为不变。

## 验证

- 仅文档修改，无代码改动；已执行 `npx tsc -p server/tsconfig.json --noEmit --skipLibCheck`、`npx tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 确认新命令通过，`git diff --check` 通过。

## 关联文档

- 根 `AGENTS.md`「常用验证命令」「类型检查范围（强制）」
- `server/AGENTS.md`「验证要求」
- `docs/changes/server/2026-12-17-scan-priority-and-save-flush.md`
