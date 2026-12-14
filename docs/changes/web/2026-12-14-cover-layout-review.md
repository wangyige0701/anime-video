# 复核季卡标记与轮播计数格式

- 日期：2026-12-14
- 模块：web
- 类型：修复

## 背景

上一批改动的轮播计数模板被格式化成难读的跨行标签；季卡注释仍描述旧位置，移动端标题区域更矮，桌面偏移会让标记偏离海报。标记滚动动画也需要在组件销毁时清理。

## 目标与取舍

将计数文案收为计算属性，使模板保持单行；同步修正季卡注释、移动端偏移和动画清理。沿用既有卡片与轮播组件，不改变图集内容或数据契约。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/components/detail/DetailImage.vue` | 计数文案由计算属性提供 | 保持模板可读 |
| `web/src/components/index/SeasonCard.vue` | 修正文档注释、移动端偏移与卸载清理 | 使实现符合当前布局和生命周期 |

## 行为变化与兼容性

移动端所属系列标记留在海报下缘；组件销毁时停止文本滚动。其它行为不变。

## 验证

- `pnpm exec oxfmt` 格式化两个组件。
- `pnpm --filter web type-check`、`pnpm --filter web build` 通过。
- `node scripts/check-vue-tags.mjs` 通过。
- `pnpm exec vitest run test/web/image-dots.test.ts --maxWorkers=2`：2 个用例通过。
- 桌面与移动端视觉效果未手工验证。

## 关联文档

- `web/AGENTS.md`
- `docs/modules/web/entry-display.md`
