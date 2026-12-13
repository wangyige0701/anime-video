# 图片选择弹窗改用受支持的样式类

- 日期：2026-12-13
- 模块：web
- 类型：修复

## 背景

图片池扩高后的弹窗原本通过 `dialogProps.style` 限制高度，但 `openDialog()` 的参数类型只接受 Element Plus 的 `DialogProps` 和额外的 `class`。发布前 `web type-check` 因不支持 `style` 而失败。

## 目标与取舍

沿用当前对话框接口支持的 `class`，由图片选择组件的全局样式约束弹窗高度；保持图片池、滚动和候选行为不变。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/components/detail/bangumi-sync/SyncDialog.vue` | 为图片弹窗传入专属类名 | 遵守 `OpenDialogOptions` 类型 |
| `web/src/components/detail/bangumi-sync/ImagePicker.vue` | 用该类设置最大高度与纵向滚动 | 保留可达的页脚操作 |

## 实现要点

弹窗保留 `top: 2vh`，通过 `.bangumi-image-picker-dialog` 设置 `max-height: 96dvh` 与 `overflow-y: auto`。该类是挂载到 `body` 的对话框元素，因此使用组件内的全局选择器。

## 行为变化与兼容性

用户可见行为与上一条图片池修复相同；仅修正类型与样式挂载方式。

## 验证

- `pnpm --filter web type-check`：通过。
- `pnpm --filter web build-only`：通过。
- 发布前全量测试 `pnpm exec vitest run --maxWorkers=2`：153 个文件、1477 个用例通过；本次只调整弹窗样式，未新增逻辑分支。
- 未在浏览器中手工检查弹窗布局。

## 关联文档

- `docs/modules/web/bangumi-sync.md` 的「图片（第 2 步）」
