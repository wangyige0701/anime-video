# 修复：`library reset-prefix` 漏算主季指针，整库副本会留下悬空 `mainSeasonId`

## 背景

`mainSeasonId` 是本轮新增的字段：系列的简介 / 日期 / 类型 / 状态按它指向的那一季投影。
它和 `hostSeasonId` 一样是**指向某一季 id 的外键**，而 `mainSeasonId` 还允许指向
合并成员系列下的季（跨系列）。

`server/src/library/reset-prefix.ts` 的 `resetPrefixContent()` 是「整库副本换前缀」的
唯一实现：重算系列 / 季 / 集的 id，并把所有**指向实体的字段**跟着改。它写了
`hostSeasonId`、`mergedIds`、`mergedSeasonOrder`、图序键，唯独没有 `mainSeasonId`
——这函数在字段出现之前就写好了，新增字段时漏登记。

## 问题（已确认）

漏算不会抛错，只会留下旧 id：

1. `reset-prefix` 之后，副本里 `mainSeasonId` 仍是**旧前缀算出的 id**；
2. 读取层对悬空指针是「静默回落」设计（`resolveMainSeasonSource()` 找不到就返回
   `undefined`，系列回到自身字段），所以页面不报错、接口 200；
3. 结果是副本里那次主季选择**悄悄丢了**，库文件里还留着一个永远解析不出来的 id；
4. 副作用：`createSeason()` / `applyChangeSet()` 的「系列还没有主季时自动把首个绑定季
   设为主季」判断用的是 `!mainSeasonId`——悬空但非空的值会让这条自动兜底也不再触发。

复现方式是单测：`server/test/library/reset-prefix.test.ts` 的夹具补上
`mainSeasonId`（指向合并成员的季）后，未修复版本把它原样留在旧 id 上。

影响面：只有 `pnpm server cli library reset-prefix`（整库复制导致前缀冲突时的修复命令）
会走到这里；日常读写、扫描、同步都不经过这个函数。实库当前只有 1 个系列设了主季，
且还没跑过该命令。

## 做了什么

- `resetPrefixContent()` 增加与 `hostSeasonId` 同一套规则的重算：
  - 能按「旧季 id → 系列名 + 季名」索引找到 → 换成新前缀算出的 id；
  - 找不到（季已被删）或指向别的库 → 清空并计入 `dropped`，让系列回落到自身字段；
- 顶部注释的字段清单补上 `mainSeasonId`，并写清「指向实体的字段新增时必须登记到这里」；
- `docs/modules/server/library-file.md` 的修复流程同步这一条，避免下个字段又漏。

## 验证

- `pnpm exec vitest run server/test/library/reset-prefix.test.ts`：5 个用例通过
  （原 4 个 + 新增「悬空 / 库外主季指针清空并计入 dropped」）。
- 夹具里的 `mainSeasonId` 断言：修复前留在 `OLD` 前缀的 id，修复后是 `NEW` 的同一季。
- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过；
  `node scripts/check-undefined.mjs` 通过。

## 未验证

没有在真实片库上跑 `library reset-prefix --apply --yes`（会改写库文件并断开跨库引用，
属于用户决定）；本次只做纯变换 + 单测。
