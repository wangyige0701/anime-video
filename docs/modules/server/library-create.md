# 新建系列 / 新建季（`server/src/library/create.ts`）

创建流程是「目录 → 扫描 → 资料」三步：系列与季都要由扫描从目录派生，手搓实例会绕开库文件、
id 派生与合并关系规范化。接口放在 `LibraryController`（`/data` 前缀下，受 `localOnly()` 保护）。

## 接口

| 方法 | 路径                    | 入参                                                                     | 返回                           |
| ---- | ----------------------- | ------------------------------------------------------------------------ | ------------------------------ |
| GET  | `/data/library/roots`   | —                                                                        | `[{ index, path }]`            |
| GET  | `/data/library/entries` | `?rootIndex=`                                                            | `{ directories, series[] }`    |
| POST | `/data/library/series`  | `{ rootIndex, directoryName, season, seriesProfile? }`                   | `{ series, season, warnings }` |
| POST | `/data/library/season`  | `{ seriesId, directoryName, subjectIds, profile?, entry?, imageSizes? }` | `{ season, series, warnings }` |

`/library/roots` 是只读的根目录选项：抽屉提交的是 `rootIndex`，`path` 只用于「最终创建在哪儿」的预览。顺序必须与 `getDirectories()` 一致，否则下标会指到别的根。文件名与库文件内容都不在这里暴露（路径本来就在系列 DTO 里）。

`/library/entries` 是某个根下的**目录现状**：`directories` 是直接子目录名（不含点目录），`series[]` 是扫描出的系列及其季目录名。抽屉用它做两件事——「系列目录名」可以直接选一个已有系列（往它里面加一季），以及**提交前判重**。只看系列列表不够：根下可能放着还没扫成系列的普通目录，同名新建一样 409。这里**不强制重扫**，结果稍旧最多漏报，创建时的 409 兜底；盘符离线直接 409，不伪装成空目录。

`season` 的形状（`library/season` 就是它平铺 + `seriesId`）：

```jsonc
{
	"directoryName": "第 1 季",
	"subjectIds": [12345], // ≤3，可空（有些 OVA 没有独立条目）
	"profile": { "title": "…", "description": "…", "date": { "year": 2026, "month": 10 }, "types": [1], "status": 2 },
	"entry": { "asEntry": true, "hostSeasonId": "" },
	"imageSizes": ["large", "common"], // 顺序即季图集顺序，空数组 = 不下载
	"imageRefs": [".img/cover.jpg"], // 复用该系列 .img 里的已有图片（新建季时用），顺序即追加顺序
}
```

## 执行顺序

1. `rateLimiter.consume('createSeries' | 'createSeason')`，再 `assertDiskSpace(根目录)`。
2. `LibraryRoot.load(root)`：新根现场建 v2 库文件；旧格式 / 损坏 / 前缀冲突转 409。
3. 新建季时先 `resolveImageRefs()` 校验 `imageRefs`（必须是 `.img/` 直接子文件且真实存在，整批 400），**再**建目录——引用不合法时不留空季目录。
4. `resolveCreateTarget(root, directoryName)` 建系列目录；`resolveCreateTarget(系列目录, 季名)` 建季目录；
   再 `mkdir` 系列下的 `.img`（同一事务里，只建目录不建文件）。
5. 图集：下载的条目封面按 `imageSizes` 顺序在前（首图即季封面），`imageRefs` 按数组顺序追加、去重；下载失败只 warning，复用图片照常写入。
6. `Series.getAllSeries(true)` / `Series.updateSeries()` 重扫，按「目录名 + 父目录」取实体。新建季在 `updateSeries()` 后直接读 `series.seasons` 取目标季，不再重复 `Season.getAllSeasons()`。
   **名称一律用 `path.basename(建出来的路径)`**：`resolveCreateTarget()` 内部做了 NFKC 与首尾空格处理，
   拿原始输入比对会找不到实体。
7. 写季资料（`updateProfile`：`title/description/date/types/status/subjectIds`）→ 归属（`updateEntry`）
   → 图集（`downloadSubjectImages` 后按请求顺序 `updateImages`）→ 系列主节点字段（缺省复制首季资料）
   → `waitDataSave()`。
8. 返回完整 DTO。扫描后找不到实体是 500（说明扫描与目录不一致），不是 400。

## 回滚

失败时按「先季、再 `.img`、后系列」`fs.rmdir()`（**只能删空目录**）。不用 `rm -rf`：
万一在建目录与失败之间用户往里面放了文件，这里必须停下并把路径写进日志。

新建季时**不碰系列目录**（它是既有的，`rmdir` 会删掉一个空的既有目录）。

## 重名

`resolveCreateTarget()` 在**建目录之前**用 `lstat` 判存在，冲突一律 409。两个调用点把这条
「目录已存在」换成能指导下一步的说法（`describeExistingTarget()`）：

- 系列目录已存在 → 提示「要往这个系列里加一季，请在系列目录名里直接选它」。
  用户真正想要的多半是加季，而不是换个名字重开一个系列；
- 季目录已存在 → 提示「该系列下已有同名目录，换一个季目录名」。

前端已经用 `/library/entries` 做了判重，这里兜住列表过期（刚在资源管理器里建了同名目录）的情况。

## 资料与图片的缺省规则

- 用户没填 `profile.title` 时才去 `getSubject()` 取条目详情补（`name_cn || name` / `stripSummary` / `parseDate`）；
  取不到（未配置、代理不可用）就只用用户填的部分——建目录不该依赖远端。
- **不在这里推断类型与状态**：`resolveTypes()` 可能调用模型，创建流程不该因为 AI 不可用而失败；
  确认页已经带着预览算好的类型，直接传 `profile.types`。
- 图片下载失败（含 Bangumi 未配置）只进 `warnings`，不回滚：目录与资料已经对了，封面是可选增强。
  图集只写下载成功的部分，且用严格版 `updateImages()`。

## 安全

- 目录名永远只是名字：路径由 `resolveCreateTarget()` 用「已授权父目录 + 规范化名」拼出，
  调用方给不出绝对路径；`.data` 与点开头名字在名称策略里直接拒绝。
- 新建季的 `seriesId` 走 `Series.getSeriesById()`（校验目录仍在白名单内），季目录必须直接位于该系列下。
- 限流在建目录之前；磁盘余量在建目录之前。

## 验证

`server/test/library-create.test.ts`：真建目录、真扫描、真写库（库根是临时目录，不出网），
覆盖「系列 + 首季 + `.img`」「同名冲突不覆盖」「季名非法时回滚系列目录」「根下标越界」
「系列资料缺省复制」「新建季默认不独立」「重名冲突」，以及参数模式的三条边界。
