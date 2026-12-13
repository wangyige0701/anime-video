# Bangumi 系列封面候选按所属季过滤并扩大图片池

- 日期：2026-12-13
- 模块：web
- 类型：修复

## 背景

合并组中打开任一系列的封面选择器时，系列节点直接使用整次预览的全部 `subjects`，会把其他系列所属季的封面也列出来。图片池原先最多高 280px，常规桌面视口只能看到约一行半。

## 目标与取舍

系列节点只显示该系列所属季绑定的 Bangumi 条目，季节点继续只显示本季条目。保留现有按节点下载和落盘方式。图片池高度增至可同时显示三行封面，并限制在视口内；已选区增高时允许外层对话框滚动。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/utils/bangumiImagePick.ts`、`test/web/bangumi-image-pick.test.ts` | 新增节点候选过滤与主系列、成员系列、空归属测试 | 固定候选范围 |
| `web/src/components/detail/bangumi-sync/useBangumiSync.ts` | 调用纯函数生成候选 | 替换系列节点返回全部条目的逻辑 |
| `web/src/components/detail/bangumi-sync/ImagePicker.vue`、`SyncDialog.vue` | 图片池上限 560px，弹窗高度受视口限制且可滚动 | 展示三行并保留页脚操作 |
| `docs/modules/web/bangumi-sync.md`、`web/AGENTS.md` | 同步当前候选与布局规则 | 保持文档与实现一致 |

## 实现要点

系列节点用节点键确定目标系列 id，再汇集 `preview.seasons` 中该系列各季的 `subjectIds`；季节点只取其自身的 `subjectIds`。统一用这些 id 过滤 `preview.subjects`，空归属返回空列表。图片池使用视口高度约束，弹窗最大高度为 `96dvh`，超出时可滚动。

## 行为变化与兼容性

只影响封面选择面板中的可选远程图，不改变已选图、已有本地图、下载接口或持久化格式。窄视口受可用高度限制，可能无法同时显示三行。

## 验证

- `pnpm --filter web type-check`：通过。
- `pnpm exec vitest run test/web/bangumi-image-pick.test.ts`：28 个用例通过，覆盖多系列、多季与缺失归属。
- `pnpm --filter web build-only`：通过，仅构建前端资源，未生成安装包。
- 未连接实际 Bangumi 数据在浏览器中手工检查弹窗布局。

## 关联文档

- `docs/modules/web/bangumi-sync.md` 的「图片（第 2 步）」
- `web/AGENTS.md` 的 Bangumi 同步约定
