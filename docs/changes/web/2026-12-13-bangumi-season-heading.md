# Bangumi 确认页季分组头改用当前季标题

- 日期：2026-12-13
- 模块：web
- 类型：修复

## 背景

匹配步骤已经显示本地季标题，但资料确认步骤的季分组头仍显示目录名。截图中季标题为「平凡职业造就世界最强」，分组头却写「第1季」。剧集确认步骤及图片选择弹窗也沿用了目录名。

## 目标与取舍

三个位置用同一规则辨认本地季：优先当前季标题（预览的 `fromTitle`），再退回目录名与序号。拟同步的 Bangumi 标题（`title`）仍只出现在字段差异里，避免把未提交的标题当作当前标题。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/utils/bangumiSync.ts` | 增加季分组标题函数 | 统一取值与回退规则 |
| `web/src/components/detail/bangumi-sync/` | 资料、剧集、图片弹窗复用标题函数 | 避免同一季在不同步骤显示不同名字 |
| `test/web/bangumi-sync.test.ts` | 覆盖标题与空值回退 | 防止再次退回目录名优先 |
| `web/AGENTS.md`、`docs/modules/web/bangumi-sync.md` | 更新当前展示规则 | 与实现保持一致 |

## 行为变化与兼容性

仅修改同步确认界面的显示文案；匹配、预览、提交数据及 HTTP 契约不变。

## 验证

- `pnpm --filter web type-check`：通过。
- `pnpm exec vitest run test/web/bangumi-sync.test.ts`：57 项通过。
- `pnpm --filter web build-only`：通过。
- `node scripts/check-vue-tags.mjs`、`node scripts/check-undefined.mjs`、`git diff --check`：通过。
- 未手动重走依赖 Bangumi 与 AI 服务的同步对话框。

## 关联文档

- `web/AGENTS.md` 的合并同步范围约定。
- `docs/modules/web/bangumi-sync.md` 的三步流程。
