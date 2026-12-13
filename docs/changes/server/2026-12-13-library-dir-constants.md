# 库内目录名常量与隐藏目录复核

## 目录名唯一来源

新增 `shared/library-dirs.ts`：`DATA_DIR_NAME`、`IMAGE_DIR_NAME`、`TRASH_DIR_NAME`、`IMAGE_REFERENCE_PREFIX`。文件只导出字符串、不 `import` 任何模块，主线程与服务端各处都从这里取：

- `server/src/library/paths.ts`：删除本地 `.data` / `.trash` 声明，改为导入并 `export { DATA_DIR_NAME, TRASH_DIR_NAME }` 保持既有调用方不变；`ensureImageDir()` 用 `IMAGE_DIR_NAME`。
- 路径拼接与引用：`create.ts`、`UploadController`、`upload/images.ts`、`bangumi/images.ts`、`image-prune.ts`、`data/series.ts`（列图 / 写图 / `isImageReference()`）、`schema/image-prune.ts`、`web/src/utils/bangumiImagePick.ts`。
- 图片哈希 worker 保持零依赖：它只接收主线程拼好的绝对路径，不导入项目模块；即使以后需要目录名，也应只引 `shared/library-dirs.ts`，不会把 `paths.ts` 的 `fs` / `child_process` 带进 worker 包。
- `server/cli/library.ts` 的状态报告同样改用常量，不再手写 `.data`。

## 隐藏目录复核（确认既有覆盖）

- `.data`：启动流程对每个库根 `markHidden(dataDirOf(root))`（无条件重设，跨盘/同步工具丢属性也能补回）；新建空库走 `ensureDataDir()`（建目录 + `ensureHidden()`）。
- `.img`：新建系列走 `ensureImageDir()`；写入（`Series.writeImageFile`）、列图（`getImageLibrary`）、创建图片上传目录（`UploadController`）都会 `ensureHidden()`；进程内缓存保证每个目录只跑一次 `attrib`。
- 两者都只在 Windows 上执行 `attrib`，失败返回 `false` 不阻断业务；Linux 上点目录天然隐藏。

## 验证

- `server/test/library-paths.test.ts` 新增 2 例：`paths.ts` 再导出与 shared 常量一致、引用前缀恒为「目录名 + 斜杠」；8 例全过。
- 图片相关测试（`bangumi-image-fetch`、`image-refs`、`image-prune`）全过；双端类型检查通过。
- 文档：`server/AGENTS.md`、`docs/modules/server/image-library.md`。
