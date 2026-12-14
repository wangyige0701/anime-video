# 明确剧集同步变化原因并调整图片批量操作

- 日期：2026-12-14
- 模块：web
- 类型：修复

## 背景

同步预览把标题、类型和集数数字合并为一个勾选项。旧集缺少独立集数数字时，虽然标题相同，勾选仍然合理，但界面只显示“原集标题”，让人误以为要替换相同标题。图片选择页同时显示全选与取消，单图已选时也不随状态变化；已选区使用原生滚动条，与项目约定不一致。

## 目标与取舍

保持一次勾选同时写入集资料的现有契约，按字段标出实际变化。图片批量操作改成一个随状态切换的按钮，并显示当前规格已选数量；已选区改用 `el-scrollbar`。复核本轮辅助函数与注释，删除可传入无效批量大小的参数，并修正批量候选内部重复项处理。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/utils/bangumiSync.ts`、`PreviewStep.vue` | 拆出标题、类型与集数差异并分别展示 | 解释标题相同仍可勾选的原因 |
| `ImagePicker.vue`、`web/src/utils/bangumiImagePick.ts` | 单按钮批量切换、计数、主题滚动与去重 | 简化交互并遵守滚动规范 |
| `web/src/utils/bangumiSearchPreferences.ts`、`useBangumiSync.ts` | 补充存储边界与恢复时机注释 | 说明本地存储失败不影响同步 |
| `web/src/components/index/SeasonCard.vue`、`web/src/utils/imageDots.ts` | 补充悬停动画清理与分页阈值注释 | 让本轮 UI 边界可查 |
| `test/web/bangumi-sync.test.ts`、`test/web/bangumi-image-pick.test.ts` | 覆盖标题相同但集数待补和候选重复 | 验证实际边界 |

## 行为变化与兼容性

旧集可继续同步官方集数，预览会明示“未设置 → 官方集数”；标题未变时不再误显示原标题。图片批量按钮仅影响当前规格，原有图片顺序和其它规格保持不变。接口与持久化格式不变。

## 验证

- `pnpm --filter web build` 通过，含类型检查。
- `pnpm exec vitest run test/web/bangumi-sync.test.ts test/web/bangumi-image-pick.test.ts test/web/bangumi-search-preferences.test.ts test/web/image-dots.test.ts --maxWorkers=2`：94 个用例通过。
- `node scripts/check-vue-tags.mjs`、`node scripts/check-undefined.mjs`、`git diff --check` 通过。
- 桌面弹窗的实际鼠标与拖拽交互仍未手工验证。

## 关联文档

- `web/AGENTS.md`“详情页 Bangumi 同步”
- `docs/modules/web/bangumi-sync.md`
