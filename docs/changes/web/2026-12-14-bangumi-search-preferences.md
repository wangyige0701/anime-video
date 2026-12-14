# Bangumi 候选筛选与系列检索偏好

- 日期：2026-12-14
- 模块：web
- 类型：功能

## 背景

多选候选条目后，已选文字占满输入区域，输入筛选不便；每次同步同一系列都要重设搜索页数和额外关键词。

## 目标与取舍

候选下拉框收起已选标签，并在选取后清空筛选词。检索页数、成员关键词、自定义关键词和匹配说明按系列 ID 保存在本机浏览器；不写服务端设置，以免同一系列在不同设备上的检索偏好相互覆盖。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/components/detail/bangumi-sync/MatchStep.vue` | 压缩已选标签、输入仅作筛选 | 保留输入空间 |
| `web/src/utils/bangumiSearchPreferences.ts` | 按系列读写与校验本地偏好 | 下次同步快速恢复 |
| `web/src/components/detail/bangumi-sync/useBangumiSync.ts` | 恢复并观察检索参数 | 接入既有同步流程 |
| `test/web/bangumi-search-preferences.test.ts` | 覆盖系列隔离和损坏数据 | 验证回退边界 |

## 行为变化与兼容性

只存浏览器本地检索偏好，不改服务端配置与同步数据格式。浏览器禁用本地存储时按默认值运行。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm exec vitest run test/web/bangumi-search-preferences.test.ts test/web/bangumi-sync.test.ts --maxWorkers=2`：60 个用例通过。
- `node scripts/check-vue-tags.mjs`、`git diff --check` 通过。
- 下拉框与跨会话恢复未在浏览器手工验证。

## 关联文档

- `web/AGENTS.md`“详情页 Bangumi 同步”
