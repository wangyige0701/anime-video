# 隐藏当前规格没有图片的条目分组

- 日期：2026-12-14
- 模块：web
- 类型：修复

## 背景

图片选择器切换到某一规格时，没有该规格图片的条目仍显示“0 张”，全部缺失时也不显示空状态。

## 目标与取舍

按规格生成图片组时过滤空组，让图片池只展示实际可选图片；零图片时沿用现有空状态提示。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/utils/bangumiImagePick.ts` | 提取按规格过滤非空组的纯函数 | 统一分组规则并可测试 |
| `web/src/components/detail/bangumi-sync/ImagePicker.vue` | 使用过滤后的分组 | 不显示空条目 |
| `test/web/bangumi-image-pick.test.ts` | 覆盖单组有图及全部无图 | 验证切换边界 |

## 行为变化与兼容性

只改变图片池可见分组，不改变已选图与同步数据。

## 验证

- `pnpm --filter web build` 通过，含类型检查。
- `pnpm exec vitest run test/web/bangumi-image-pick.test.ts --maxWorkers=2`：31 个用例通过。
- `node scripts/check-vue-tags.mjs`、`git diff --check` 通过。
- 未手工验证弹窗在不同窗口高度下的布局。

## 关联文档

- `web/AGENTS.md`“详情页 Bangumi 同步”
