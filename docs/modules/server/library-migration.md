# 旧库迁移（一次性脚本）

- 状态：脚本已实现并通过临时库演练；**真库尚未执行**。
- 文件：`scripts/migrate-library.ts`（临时件，执行 + 验收后删除，`git show` 可取回）。
- 相关：`docs/modules/server/library-file.md`、`server/AGENTS.md`「库文件、前缀与 ID」。

## 为什么是一次性脚本

运行时只认 v2（`<库根>/.data/library.json`）。旧格式（根 `.video.json`，数组、绝对路径 id）只由本脚本解码，脚本执行验收后删除：
单人使用、迁移只做一次，没有"别人的旧库还没升级"这种状态。运行时不为兼容维护第二套读写语义。

## 命令

```bash
pnpm --filter server exec tsx ../scripts/migrate-library.ts [--root <path>] \
    [--stage data|images|all] [--dry-run|--apply] [--yes] [--skip-empty] [--json] [--data-dir <path>]
```

- 默认 dry-run；`--apply` 必须配 `--yes`。
- `--stage data`：形状 + 位置 + id + 引用 + 图序键；`--stage images`：`.img` 收敛；`--stage all` 依次执行。
- `--root`：只升级指定根；如果它引用了范围外尚未迁移的实体，直接拒绝（先把对应根加进白名单）。
- `--skip-empty`：允许"根存在但没有库文件"的目录跳过（默认拒绝，避免静默漏库）。
- `--data-dir`：覆盖应用数据目录，等价 `ANIME_VIDEO_DATA_DIR`。
- `--json`：机读输出。

## 前置条件（缺一不可）

1. **范围设全**：`pnpm server cli dir add <所有根>` 后 `pnpm server cli library scope` 核对；`dir add` 遇到旧格式库只登记、不刷新（刷新会因门禁失败），这是预期行为。
2. **服务已停止**：脚本先查 manager IPC，再探测 `server.port`；任一命中就退出并提示 `pnpm server cli stop`。
3. 根目录存在、可写；`.data` 不存在或为空；两代库文件不同时存在；旧库 `series[].path` 都在该根下。

## data 阶段做什么

1. 为每个 v1 库生成 12 位前缀（跨全部库排重）；已 v2 的库沿用文件里的前缀。
2. 建立全局映射：系列/季/集 `旧 id → md5(prefix + "/" + 相对路径)`；v1 的旧 id 是绝对路径 md5（**只在脚本里**按这个规则算）。
3. 改写引用：`mergedIds` / `mergedSeasonOrder` / `hostSeasonId` 按映射替换，映射不到就丢弃并计数；指向已 v2 库的 id 原样保留。
4. `mergedImageOrder`：绝对路径 → 图序键 `<prefix>/<系列名>/<相对路径>`。
5. 先算完全部库，再逐个写：备份根 `.video.json` → 写 `library.json.tmp-*` → rename → 写 `.initialized` → 读回校验（version/prefix/id/图序键）→ 比对备份 sha256 → 删除根旧文件。
6. 产出 `.data/idmap.json`（只含本库映射）与 `.data/migration-report.json`（追加）。
7. 任一库失败：先回滚该库，再回滚此前成功写过的库（删库文件/标记/idmap，旧文件缺失时从备份拷回）；`.data/backup` 保留。

## images 阶段做什么

- 要求所有库已是 v2；先备份整份 `library.json` 到 `.data/backup/library.image-migrate.<ts>.bak.json`。
- 每个系列：确保 `.img`；把系列根目录的允许扩展名图片 `rename` 进 `.img`（同名冲突 `name-2.ext`，不覆盖）。
- 同一趟遍历改写：系列 `images[].path`、各季 `images[].path`、`mergedImageOrder` 的键尾（`<前缀>/<系列>/<旧引用>` → `…/.img/<新引用>`）。
- 幂等：`.img` 已有文件、根目录无图片时不做任何事。

## 演练与验收

```bash
# 临时库（不碰真实片库）
pnpm --filter server exec tsx ../scripts/dev-library.ts --root <repo 内或临时目录> --legacy
pnpm --filter server exec tsx ../scripts/dev-library.ts --root <另一个> --legacy --merge-with <第一个>
export ANIME_VIDEO_DATA_DIR=<临时数据目录>
pnpm server cli dir add <两个根>
pnpm --filter server exec tsx ../scripts/migrate-library.ts --stage data --dry-run
pnpm --filter server exec tsx ../scripts/migrate-library.ts --stage data --apply --yes
pnpm --filter server exec tsx ../scripts/migrate-library.ts --stage images --apply --yes
pnpm server cli library scope --verify      # 全部 v2、前缀不重复
```

如果在演练时真实服务正占着 `47824`，脚本会正确拒绝；给临时环境换一个端口即可（例如 `SERVER_PORT=49999`），**不要**为了演练停掉正在用的服务。

验收点：id 符合公式、跨库 `mergedIds` 仍指向正确系列、图序键顺序不变、备份在 `.data/backup`、根目录无旧 `.video.json`、`--verify` 通过、二次执行全部跳过。

## 真库执行顺序（由用户确认时间）

```text
0) dir add 全量根 → library scope 核对
1) pnpm server cli stop
2) --stage data --dry-run           ← 把范围表贴给用户确认
3) --stage data --apply --yes
4) library scope --verify
5) --stage images --apply --yes
6) 启动服务抽查 2–3 个系列
7) 前端重映射生效后，单独提交删除 scripts/migrate-library.ts 与 server/test/library/migrate.test.ts
```

**迁移后不可回退旧版本**；回退只有手工把 `.data/backup/video.json.v1.*.bak` 复制回根目录并删除 `.data`。

## 测试

`server/test/library/migrate.test.ts`（随脚本一起删除）：

- dry-run 不改文件；
- 两库 + 跨库 `mergedIds` + 图序键：id 公式、引用、备份、idmap、报告；
- 二次执行跳过、不再生成备份；
- 缺库文件未加 `--skip-empty` 拒绝；
- images 阶段移动文件并改写引用/图序键、保留备份；
- 时间戳不含冒号。
