# 真库迁移执行：`--data-dir` 早解析与早期路径字段兼容

## 背景

按用户提供的真实目录（`E:\动画`、`G:\番剧`、`H:\番剧`、`I:\番剧`、`F:\动画`）执行一次性迁移。首次 dry-run 直接失败，暴露出脚本对存量数据的两处假设问题：

1. `--data-dir` 在 `runMigration()` 里才写 `ANIME_VIDEO_DATA_DIR`，而 `server/data/common` 在模块导入阶段就把数据目录固定为静态字段，运行时（`loadRuntime()`）又是在模块顶层加载的；结果参数形同虚设，脚本只读服务目录的白名单，真库一条都扫不到。
2. 范围核对要求每条 v1 系列都有 `path`。真实库里 `E:\动画` 有 2 条早期记录只有 `rootPath`（字段改名前的存量），直接报「缺少 path 的系列，无法核对范围」。

## 改动

- `scripts/migrate-library.ts`
    - 新增 `applyDataDirFromArgv()`，在 `loadRuntime()` **之前**从 `argv` 预解析 `--data-dir <path>` 与 `--data-dir=<path>`；缺省不影响已有环境变量。`runMigration()` 内的设置保留，供程序化调用。
    - `LegacySeries` 补 `rootPath`；`assertLegacySeriesPaths()` 与 `seriesNameOf()` 按 `path → rootPath → 目录名` 取系列目录。运行时本来就用「库根 + 系列目录名」定位系列，存储字段缺失不是错误。
- `server/test/library/migrate.test.ts`
    - 新增 `--data-dir` 两种写法的解析用例（含「没给参数不覆盖」）。
    - 新增 `rootPath` 变体 / 全缺 `path` 变体的迁移用例，断言 id 仍为 `md5(prefix + "/" + 目录名)`。
- `docs/modules/server/library-migration.md`：状态改为真库已执行，补参数时序与三种路径形态说明。

## 真库执行结果

```text
E:\动画  prefix=6819e65e4b12  14 系列 / 17 季 / 207 集   图片 16
G:\番剧  prefix=32f81cc1cec9  28 系列 / 71 季 / 712 集   图片 28
H:\番剧  prefix=a9f9a6e951d5  27 系列 / 57 季 / 644 集   图片 27
I:\番剧  prefix=90c4a61a970d  31 系列 / 52 季 / 599 集   图片 33
F:\动画  prefix=0ff301a18c3e   8 系列 / 12 季 / 136 集   图片  8
```

- data 阶段：5 个库全部 v1 → v2，`丢弃无法映射的引用 0 条`；旧 `.video.json` 与备份 sha256 校验一致后才删除。
- images 阶段：112 张图片全部移入各系列 `.img/`，重命名 0、同内容去重 0；系列根目录不再残留图片文件。
- 复核：`library status` 五个库均为 v2；`library scope --verify` 配置系列与磁盘系列一一对应（仅配置有 0 / 仅磁盘有 0），前缀互不重复。

## 验证

- `pnpm exec vitest run server/test/library/migrate.test.ts`：11 个用例通过。
- 迁移后 `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck`、`pnpm exec vitest run` 全量回归见后续提交。

## 备注

迁移后不可回退旧版本；如需回退，把 `.data/backup/video.json.v1.*.bak` 复制回根目录并删除 `.data`。脚本与 `migrate.test.ts` 在前端验收通过后单独提交删除。
