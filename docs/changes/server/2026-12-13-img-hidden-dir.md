# Windows 下系列 `.img` 目录补隐藏属性

- 日期：2026-12-13
- 模块：server
- 类型：优化

## 背景

`.data` 早已在创建与启动时设置 Windows 隐藏属性，而 `.img`（每个系列目录下的用户图片库）没有：Windows 不认点前缀，资源管理器里会把它当普通子目录显示，容易被误拖、误删。Linux 下点目录天然隐藏，只需要 Windows 处理。

## 改法

- `src/library/paths.ts` 抽出 `ensureHidden()`：进程内按绝对路径缓存，同一目录只跑一次 `attrib +h`；失败返回 false，不阻断业务。`ensureDataDir()` 改用它。
- 新增 `ensureImageDir(seriesDirectory)`：建 `.img` 并补隐藏属性。
- 三条兜底路径（旧数据不用等脚本）：
    1. `library/create.ts` 新建系列：`.img` 用 `ensureImageDir()` 创建；
    2. `UploadController.resolveImageTarget()`：上传落位前建目录后 `ensureHidden()`；
    3. `Series.writeImageFile()` 与 `getImageLibrary()`：写入、列图片这两个最高频的图片入口顺手补属性（列图片时只在旧目录未隐藏时真正 spawn 一次）。
- `.data` 的兜底原本就有：启动时对每个根 `markHidden(dataDirOf(root))`，新建库走 `ensureDataDir()`。

## 老数据处理

一次性脚本 `scripts/hide-img-dirs.ts`（执行后已删除）：读目录白名单 → 遍历根下的系列目录 → 对存在的 `.img` 执行 `attrib +h`。只改属性，不改名、不动引用。

执行结果：5 个根、108 个 `.img`，失败 0；抽查确认属性带 `H`。之后由上面的三条兜底路径保证新增数据。

## 验证

- `GET /data/series/:id/images` 触发 `getImageLibrary()` 前后对比：`attrib` 从无 `H` 变为 `H`。
- 服务端 `tsc -p server/tsconfig.build.json --noEmit` 通过。
- 未覆盖：NAS / 只读挂载下 `attrib` 失败（代码按失败处理，只告警/返回 false）。
