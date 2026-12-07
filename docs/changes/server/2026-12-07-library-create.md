# P7b：新建系列 / 新建季接口

日期：2026-12-07
范围：`server/src/library/create.ts`、`server/src/schema/library-create.ts`、`server/controller/LibraryController.ts`

## 做了什么

`POST /data/library/series` 与 `POST /data/library/season`：建目录 → 扫描 → 写资料/归属/图集，
失败按「先季、再 `.img`、后系列」`rmdir` 回滚（只删空目录）。

- 目录名只是名字：路径一律由已有的 `resolveCreateTarget()` 拼（名称策略、父目录授权、逃逸检查、
  `.data` 保护、已存在检查含悬空链接、建后复核），**接口不接受绝对路径**。
- 名称取 `path.basename(建出来的路径)` 做后续查找：`resolveCreateTarget()` 内部做了 NFKC 与
  首尾空白处理，用原始输入比对会扫不到实体。
- 首季必建：季来自系列目录下的子目录扫描，只建系列会得到「详情页空白、也绑不了资料」的壳。
- 资料缺省规则：只有用户没填标题时才去取条目详情；**不在这里推断类型/状态**（`resolveTypes()`
  可能调模型，创建流程不该依赖 AI）；图片失败只进 `warnings`，不回滚。
- 新建季在没有 `subjectIds` 时默认 `asEntry=false`：没有条目的「独立卡片」点不进任何内容。
- 限流（`createSeries` / `createSeason`）与磁盘余量都在建目录之前。

## 为什么这么做

设计 `03` 里已经定好「先季后系列、只删空目录」的回滚方向和「条目绑在季上」的绑定单位，
这一批只是把它落成代码。两个容易踩的点写在了模块文档里：**不要手搓 `Series`/`Season` 实例**
（会绕开库文件、id 派生与合并关系规范化），**不要在回滚里用 `rm -rf`**（用户可能已往新目录放了文件）。

## 验证

- `server/test/library-create.test.ts`（10 例）：真建目录、真扫描、真写库，库根是临时目录，全程不出网。
  覆盖系列 + 首季 + `.img`、同名冲突不覆盖、季名非法回滚系列目录、根下标越界、
  系列资料缺省复制、新建季默认不独立、新建季重名冲突、参数模式三条边界。
- `tsc -p server/tsconfig.build.json --noEmit`、全量 `vitest run`（**119 文件 1084 例**）通过。
- 没有对真实库执行任何创建请求：这条流程会建目录，跑一次就留下真实目录，只走用例。
