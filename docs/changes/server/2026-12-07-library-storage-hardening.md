# 存储加固：退出前落盘、重复 id 拒绝、写盘失败告警

## 背景

真库迁移完成后对存储层做了一次审计（规模、字段完整性、id、图片引用、写盘路径），两处会在真实使用中造成数据问题：

1. **退出不落盘**：`Data` 的保存是 500ms 防抖，正常写请求走 `waitDataSave()` 等到落盘；但扫描时的 `normalizeMergeRelations()`、图序清理等后台写没有等待者。用户改完立刻关服务或进程收到 SIGTERM 时，关闭流程只关日志就 `process.exit()`——防抖窗口内的修改直接丢失。
2. **重复 id 静默**：`decodeLibrary()` 只校验最小形状，不校验 id 唯一性。库里出现重复 id 时 `Series.cache` 会互相覆盖，表现为「某个系列变成另一个系列」且没有任何报错，排查成本极高。
3. **写盘失败静默**：`Data.doSave()` 的 `catch` 只 reject 等待者；后台写没有等待者，磁盘满/权限变化时错误无处可去，表现为「保存成功」。

## 改动

- `server/data/library/index.ts`：新增 `LibraryRoot.flushAll()`，按实例集合去重（同一物理库可能被多个根目录共用），`await` 每个实例的 `save()`。
- `server/cli/server.ts`：`onAfter` 先 `LibraryRoot.flushAll()` 再关日志与 `process.exit()`；flush 失败写 stderr 并把 `exitCode` 置 1。
- `server/data/library/file.ts`：`decodeLibrary()` 增加系列 / 季 / 集 id 唯一性校验与季、集记录的最小形状校验；重复时抛 `重复的 x id`，启动阶段直接拒绝。
- `server/data/data.ts`：`doSave()` 失败时向 stderr 输出 `Failed to save <path>`，保留 `isDirty`，下一次显式 `save()` 仍会重试。
- `server/test/library.test.ts`：新增「重复 id 的库文件直接拒绝」用例（系列 / 季 / 集三种）。

## 审计结论（真实库）

5 个根共 108 系列 / 209 季 / 2298 集 / 112 张图片引用，紧凑 JSON 合计 496 KB。

- 系列与季的 `description / date / types / status` 全部存在；季的 `subjectIds` 空、`asEntry=false`、`hostSeasonId=''` 符合旧数据未绑定的真实状态，不是迁移丢失；
- 集 `sourceId` 全为空串、`kind` 分布合理；无重复 id、无绝对路径、无反斜杠路径；图片引用全部为 `.img/<文件名>`；
- 季 `title` 全部非空，其中 53 季等于目录名（旧库本来如此，不是迁移补的）。读取层对空串才回落，因此运行结果一致；规范化为空串可让目录改名后标题跟随，但会改真实库，本轮未动。

性能：全库常驻内存，字段读取走 `Entity.field()` 缓存，列表接口无磁盘 IO；单文件整写 + 500ms 防抖，496 KB / 目标 1.5 MB 都在几十毫秒内。设计 `01` 已论证不分片，本轮不重新评估。

## 验证

- `pnpm exec vitest run server/test/library.test.ts`：8 例通过。
- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- 全量 `pnpm exec vitest run`：106 文件 / 961 例通过。

## 备注

`flushAll()` 只覆盖已加载的库；未加载的根没有内存修改，无需 flush。退出时若有请求仍在执行，`server.close()` 已先等待/限时 10 秒，之后的 flush 只处理后台写。
