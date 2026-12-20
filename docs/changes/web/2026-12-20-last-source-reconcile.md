# 「上次来源」只记站点字幕组并自愈旧的前缀错记录

- 日期：2026-12-20
- 模块：web
- 类型：修复

## 背景

用户反馈：上次来源记录显示 `黒ネズミたち`（发布者写在标题里的前缀），实际站点字幕组是 `Kirara Fantasia`；上一次解析错、这一次又对了。原因包含旧版把 `item.groupName` / `resolved.publishGroup.name` 当站点组名写入，以及此前缺左括号标题造成的空前缀冲突。

## 目标与取舍

- 新增 `rememberableGroup(item, publishGroupName, siteMapped)`：有站点映射（`subgroupId` 或 `subgroupName`）时只记站点字段；站点组列表可用但条目没映射时返回 `null`，宁可不覆盖也不写发布者前缀；只有整组降级（番剧页/按组 RSS 不可用）才退回前缀作临时记忆；
- 新增 `reconcileLastSource(record, items, groups?)`：打开抽屉与搜索成功后校正旧记录——旧记录 `groupName` 是发布者前缀时按本次条目 `groupName → subgroupName` 改成站点组；按 `subgroupId` 对齐当前站点显示名；缺 id 时补齐；已是正确或无法识别返回 `null` 不写回；
- 校正后调用 `preferRememberedGroup()`，在用户没手动点过 tab 时把默认选中让回记忆组。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/utils/lastSource.ts` | 新增 `LastSourceItemLike`、`LastSourceGroupLike`、`rememberableGroup()`、`reconcileLastSource()` | 写入/校正规则集中为纯函数 |
| `web/src/components/library/SourceSearchDrawer.vue` | 接入上述函数；`loadLastSource()` / `search()` 后校正并 `preferRememberedGroup()` | 修旧记录提示与默认选中 |
| `test/web/last-source.test.ts` | 新增 4 组用例覆盖写入、校正、改名、未知名称 | 防止回归 |
| `web/AGENTS.md`、`docs/modules/web/source-search.md` | 同步写入与自愈规则 | 长期约束 |

## 验证

- `pnpm exec vitest run test/web/last-source.test.ts`：6 项通过；
- `pnpm --filter web type-check` 通过。

## 关联文档

- `docs/modules/web/source-search.md`
- `web/AGENTS.md`
