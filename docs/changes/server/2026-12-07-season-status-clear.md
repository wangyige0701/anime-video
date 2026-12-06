# 季资料支持清除状态：`status: 0`

## 背景

真实库回归时发现季资料端点拒绝 `status: 0`，导致「把季状态改回未设置」没有入口。系列侧本来就有这个能力：

- 前端 `DetailStatus.vue` 的删除按钮 → `Series.removeStatus()` → `DELETE /data/series/:id/status` → `series.updateStatus(0)`；
- 季没有对应的 DELETE 子路由，季资料又是聚合补丁端点，`seasonProfileSchema` 只放行 `writableSeriesStatus`（2/3/4）。

设计文档对季资料的要求是「写空即清空，回落只发生在未设置时」，`status = 0` 正是「未设置」。因此缺的不是一个删除接口，而是校验条件过严。

## 改动

- `server/src/schema/season-profile.ts`：`status` 放宽为 `0` 或可写状态（2/3/4）。筛选哨兵 `1`（全部）、负数、小数、字符串仍然拒绝。注释写明 `0 = 清除`。
- 数据层 `Season.updateProfile()` 不需要改：`status !== undefined` 时直接 `write('status', value)`，`resolveSeasonConfig()` 的 `config.status || 0` 保证读取回落。
- 测试：
    - 新增 `test/server/season-profile-schema.test.ts`：0 / 2 / 3 / 4 合法，1 / 5 / -1 / 1.5 / '3' 拒绝；日期 `null` 与年月范围；标题 trim 与「至少一个字段」。
    - `server/test/video.test.ts` 新增「季状态可清除」用例：写 3 再写 0，断言内存值与落盘值都是 0。
- 文档：`docs/modules/server/season-profile.md` 曾写「不能改回未设置」，改为「`0` = 清除，与系列 DELETE 同义」；`server/AGENTS.md` 的状态校验说明补同一句。

## 传参方式（前端接入时用）

```http
PUT /data/season/:seasonId/profile
Content-Type: application/json
x-csrf-token: …

{ "status": 0 }
```

- 只传 `status` 时其它字段不动（部分更新）。
- 返回完整季 DTO，`status` 为 `0`；列表条目与详情页按回落规则显示系列主节点的状态。
- 想清空状态以外的字段：标题传空串、日期传 `null`、类型传 `[]`、图集传 `[]`。

## 验证

- `pnpm exec vitest run test/server/season-profile-schema.test.ts server/test/video.test.ts`：20 例通过。
- 真库（`E:\动画` 的 BanG Dream! YUME∞MITA 首季）：`status: 3` → 200 / 3；`status: 0` → 200 / 0；`status: 1` → 400「季状态无效」。落盘 `status: 0`，标题 / 简介 / 日期 / 图集均未被连带修改。
- 全量 `pnpm exec vitest run`：106 文件 / 950 例通过；`tsc -p server/tsconfig.build.json` 通过。
