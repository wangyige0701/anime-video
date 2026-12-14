# Bangumi 季匹配展示全部已选条目

- 日期：2026-12-14
- 模块：web
- 类型：修复

## 背景

匹配步骤的条目多选框开启了 Element Plus 的标签折叠。选中多项时只显示第一项和“+N”，无法直接核对其它条目，也要额外展开提示才能移除。

## 目标与取舍

关闭标签折叠，保留原有多选、筛选和每季最多选择 10 项的规则。选中项增多时由控件自然换行，匹配面板继续使用现有滚动区。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/components/detail/bangumi-sync/MatchStep.vue` | 移除标签折叠属性 | 全部已选条目直接可见 |
| `docs/modules/web/bangumi-sync.md` | 记录匹配步骤的当前显示规则 | 保持模块说明准确 |

## 行为变化与兼容性

多选框直接显示全部已选条目；候选搜索、提交数据和接口不变。

## 验证

- `pnpm exec oxfmt web/src/components/detail/bangumi-sync/MatchStep.vue`、`pnpm --filter web type-check`、`pnpm --filter web build` 通过。
- `node scripts/check-vue-tags.mjs`、`node scripts/check-undefined.mjs`、`git diff --check -- web` 通过。
- 本次仅移除组件显示属性，没有新增逻辑分支，未运行单测；实际多选换行尚未手工检查。

## 关联文档

- `web/AGENTS.md`“详情页 Bangumi 同步”
- `docs/modules/web/bangumi-sync.md`
