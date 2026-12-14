# Bangumi 图片下载按接口上限分批

- 日期：2026-12-14
- 模块：web
- 类型：修复

## 背景

合并系列选中多季图片时，同一系列同一规格可能超过 10 个条目。图片下载接口限制 `subjectIds` 最多 10 个，旧前端把整组一次提交，导致确认同步报错。

## 目标与取舍

保留服务端每请求 10 个条目的防滥用限制；前端将已按系列和规格去重的条目再分批发送。各批次下载结果汇总后才进入原有资料写入流程。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/utils/bangumiImagePick.ts` | 分组后拆成最多 10 条的批次 | 遵守服务端请求上限 |
| `web/src/components/detail/bangumi-sync/useBangumiSync.ts` | 逐批下载并汇总 | 保持原有失败不写库语义 |
| `test/web/bangumi-image-pick.test.ts` | 覆盖 23 条拆分与空输入 | 验证边界 |

## 行为变化与兼容性

超过 10 个条目的同规格图片可继续同步；图片选择、去重和落库格式不变。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm exec vitest run test/web/bangumi-image-pick.test.ts --maxWorkers=2`：29 个用例通过。
- `git diff --check` 通过。未进行真实 Bangumi 下载手工验证。

## 关联文档

- `web/AGENTS.md`“详情页 Bangumi 同步”
