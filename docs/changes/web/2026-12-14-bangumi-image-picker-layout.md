# 图片选择按规格切换并固定弹窗页脚

- 日期：2026-12-14
- 模块：web
- 类型：功能

## 背景

多季系列会同时列出每个条目的所有图片规格，选择大量图片需要逐张点击；已选区增长后整个弹窗出现外层滚动条，确认按钮可能离开视图。选中标记在浅色海报上也不够明显。

## 目标与取舍

规格单选切换后仅展示该规格在当前节点所属条目中的图片。提供当前规格全选与取消；保留用户已经选中的其它规格与顺序。图池和已选区分别限制高度，弹窗外层不滚动，页脚保持可见。选中对勾改为有白边和阴影的高对比图标。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/components/detail/bangumi-sync/ImagePicker.vue` | 规格切换、批量操作、内部滚动与选中样式 | 提升多图选择效率和弹窗可用性 |
| `web/src/utils/bangumiImagePick.ts` | 批量追加未选图片的纯函数 | 保留原有封面顺序并防重复 |
| `test/web/bangumi-image-pick.test.ts` | 覆盖重复和空候选 | 验证批量选择边界 |

## 行为变化与兼容性

只改变选择交互与布局，图片引用与同步提交格式不变。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm exec vitest run test/web/bangumi-image-pick.test.ts --maxWorkers=2`：30 个用例通过。
- `node scripts/check-vue-tags.mjs`、`git diff --check` 通过。
- 桌面不同视口和大量图片的实际弹窗布局未手工验证。

## 关联文档

- `web/AGENTS.md`“详情页 Bangumi 同步”
