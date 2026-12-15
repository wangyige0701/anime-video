# 对齐步骤补充说明 `alignHint` 随检索偏好持久化

- 日期：2026-12-16
- 模块：web
- 类型：修复

## 问题

第 3 步（确认剧集）的补充说明 `alignHint` 只存在内存的 `ref` 里，只有第 1 步的 `matchHint` 写进了 `bangumi_search` 表。用户在第 3 步写好说明并重新对齐后，关闭对话框再查一次（第二次进入同一范围），第 3 步的说明输入框就空了（截图红框处只剩占位文案），需要重新输入。

## 改动

| 文件 | 改动 | 目的 |
| --- | --- | --- |
| `web/src/storage/schema.ts` | `bangumi_search` 增加 `alignHint` 列（string）；注释说明新增列不升 `schema.version`、原生 SQLite 靠打开时补列 | 两步说明各占一列，不混用 `matchHint` |
| `web/src/storage/schema-parser.ts` | 新增导出 `buildAddColumnSql()`：按列类型生成 `ALTER TABLE ... ADD COLUMN`，非空列带空值默认值 | 给已有表补列的 SQL 与建表 DDL 共用同一套类型映射 |
| `web/src/storage/engines/native-sqlite.ts` | `open()` 建表后调用 `ensureColumns()`：逐表读 `PRAGMA table_info` 比对列名，缺列用 `ALTER TABLE ... ADD COLUMN` 补上；查不到任何列信息时跳过 | 安卓壳老库的表不会因 `CREATE TABLE IF NOT EXISTS` 长出 `alignHint`，不补列会让带新列的写入整条失败 |
| `web/src/utils/bangumiSearchPreferences.ts` | `BangumiSearchPreferences` / `BangumiSearchRow` / `defaults` / `normalize` / `save` 全部加入 `alignHint`；两段说明的读取共用 `hintText()` | 落盘值非字符串或旧行缺列时按未填写处理，超长截断 |
| `web/src/components/detail/bangumi-sync/useBangumiSync.ts` | `watch` 加入 `alignHint` 并随偏好保存；读取后回填 `alignHint` | 第 3 步写说明即保存，再次打开同一范围时恢复；`loadPreview()` 的「`alignHint` 优先、为空回落 `matchHint`」不变 |
| `web/AGENTS.md`、`docs/modules/web/bangumi-sync.md`、`docs/modules/web/storage.md` | 偏好清单、补充说明与存储表字段同步；补原生 SQLite 补列机制说明 | 文档与实现一致 |

## 兼容与迁移

- **IndexedDB / localStorage**：对象仓库不校验列，旧行缺 `alignHint` 读成未填写；新增列不需要升 `schema.version`（升版本只用于新增对象仓库 / 索引）。
- **原生 SQLite**：`CREATE TABLE IF NOT EXISTS` 不会给已有表补列，`NativeSqliteStorageEngine.open()` 会逐表补缺列（只加不删改）；非空列用类型对应的空值默认值，避免老行违反 `NOT NULL`。

## 验证

- `test/web/bangumi-search-preferences.test.ts`：系列 / 季各存一份 `alignHint` 互不覆盖、旧行缺列按未填写处理、坏值回退默认。
- `test/web/storage-schema.test.ts`：列清单包含 `alignHint`；`buildAddColumnSql()` 对非空列 / 可选列的输出。
- `test/web/native-bridge.test.ts`：`open()` 的查询次数与「列信息为空不补列」；旧库缺 `alignHint` 时只发一条 `ALTER TABLE "bangumi_search" ADD COLUMN "alignHint" TEXT NOT NULL DEFAULT '';`。
- `oxfmt`、`web type-check`、`vite build`、`check-undefined`、`check-vue-tags`、`git diff --check` 通过。
