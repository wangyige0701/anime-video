# 旧库迁移脚本：data / images 两阶段

- 日期：2026-12-06
- 模块：server
- 类型：功能
- 涉及模块：server、根级脚本

## 背景

运行时已只认 v2（`<库根>/.data/library.json`），旧格式库（根 `.video.json`）会让服务直接拒绝启动。没有迁移脚本，这次升级对已有片库等于不可用。

按设计 `08` / `09`：迁移是一次性动作，脚本自带 v1 解码，执行 + 验收后删除，运行时零旧格式知识。

## 目标与取舍

- **一次性、不常驻**：不进启动流程、不被业务代码 import、不设 CLI 子命令；验收后删除。
- **全局一次跑完**：`mergedIds` / `mergedSeasonOrder` 允许跨库引用，只迁一个根会把另一侧变成悬空值；`--root` 只用于"单独升一个新 v1 库"，且存在跨范围引用时直接拒绝。
- **先算完再写**：Phase A 只读（前缀、全局映射、转换后的完整内容），Phase B 逐个写；任何一库失败先回滚自己，再由外层回滚此前成功的库。
- **备份先于删除**：备份根旧文件 → 写新库 → 读回校验（version/prefix/id/图序键）→ 比对 sha256 → 才删除旧文件。不 rename 第二份备份，避免回退时不知道还原哪个。
- **停机检测**：manager IPC + 端口探测双保险；dry-run 不做（只读）。
- **锁**：`.data/library.lock` 写 `pid/hostname/startedAt`；同机 + 24h 内 + pid 存活才算活跃，换机器不算（否则整库拷过去就永远起不来）。
- **images 单独 stage**：data 只改 JSON，images 动磁盘文件；混在一步里出问题很难判断是哪一步。images 先备份整份库文件，再移动文件并同一趟改写引用与图序键。

## 涉及文件

| 文件                                       | 改动                                 | 原因                           |
| ------------------------------------------ | ------------------------------------ | ------------------------------ |
| `scripts/migrate-library.ts`               | 新增                                 | 一次性迁移（v1 解码 + 两阶段） |
| `server/cli/directories.ts`                | `dir add/set/del` 刷新失败降级为提示 | 迁移前必须能把旧库登记进白名单 |
| `server/test/library/migrate.test.ts`      | 新增                                 | 临时库演练（随脚本一起删除）   |
| `docs/modules/server/library-migration.md` | 新增                                 | 操作手册与验收                 |
| `server/AGENTS.md`、根 `AGENTS.md`         | 说明脚本生命周期与 `dir add` 行为    | 文档同步                       |

## 实现要点

- v1 解码与「绝对路径 md5」只在脚本内部；运行时继续走 `LibraryRoot.makeId()`。
- 转换后的系列删除 `path`；`description/date/types/status/title/sort/kind` 原样保留；季的 `images` / `image` 字段保留给 images 阶段处理。
- `mergedImageOrder` 的旧值（绝对路径）转成图序键：相对路径相对**系列目录**，不在系列内的丢弃并计数。
- 指向已 v2 库的 id 不参与重映射（原样保留），避免把跨库引用当成悬空值删掉。
- idmap 只写本库的旧→新映射；前端合并全部库的映射，跨库引用由对方那份补齐。
- images 阶段同名冲突用 `name-2.ext` 递增，绝不覆盖；`.img` 不存在时创建；点开头文件跳过。
- `library.image-migrate.*.bak.json` 保留，供图片阶段回退。

## 行为变化与兼容性

- **迁移单向**：迁移后不能回退旧版本；回退只能手工还原 `.data/backup` 并删除 `.data`。
- `dir add` 在旧格式库上不再报错退出，而是提示先迁移（白名单已经落盘，这正是迁移脚本的范围来源）。
- 真库尚未执行；脚本与 `migrate.test.ts` 会在真库验收后删除。

## 验证

- 临时库演练（两个 v1 库 + 跨库 `mergedIds`）：
    - `migrate --stage data --dry-run` → 打印范围表，未写盘；
    - `migrate --stage all --apply --yes` → 两库转 v2，前缀不同，备份/idmap/报告齐全；
    - `library status` / `library scope --verify` → 全部 v2、前缀不重复。
- `pnpm exec vitest run server/test/library/migrate.test.ts`：6 例通过（dry-run、id/引用/图序、幂等、拒绝漏库、images 搬家、时间戳）。
- 全量 `pnpm exec vitest run`：931 例通过。
- 未验证：真实片库执行（按约定由用户确认时间，先停服务、先 dry-run）；真实 nginx 环境。

## 关联文档

- `docs/modules/server/library-migration.md`
- `docs/modules/server/library-file.md`
- `server/AGENTS.md`「库文件、前缀与 ID」
