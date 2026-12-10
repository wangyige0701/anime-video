# 修复：系列图集「设为空」变成静默不保存

## 问题（已确认）

该问题来自用户在「全项目排查」后提出的第二条：`PUT /data/series/:id/images/set` 传空数组时，
接口返回 200，但什么都没写。

链路是这样断的：

1. `Series.updateImages()` 的契约是「过滤掉不存在的引用，**全空时保持原配置**」——
   它的 `filterImageRefs([])` 返回空数组，随后 `if (!filterImages.length) return;`；
2. 控制器 `set` 分支直接把入参转给它，于是「清空」和「没有任何有效引用」在这种入参下
   完全等价：接口 200、库文件一个字节没动；
3. 前端 `patchField()` 在成功时保留乐观值（`images = []`），还会广播一次全量快照。
   用户看到图集清空、提示成功，刷新一次旧图集又回来。

复现方式：`server/test/video.test.ts` 新增用例从**控制器入口**调用 `set` + `[]`，
读磁盘上的 `library.json` 断言 `images: []`。未修复版本该断言失败（实测留在
`.img/1.webp` / `.img/2.jpg` 两条），修复后通过。

## 做了什么

- `SeriesController.updateSeriesImages()` 的 `set` 分支分流：
  - 非空：仍然走 `updateImages()`，保留「外部删掉的图片静默过滤」的宽容语义；
  - 空数组：走严格版 `replaceImages([])`，语义就是「清空图集」，会真的写 `images: []`。
- `Series.updateImages()` 的注释补一句「要清空请用 `replaceImages([])`」，
  避免下一个调用方再踩同一处语义差。
- 前端不需要改：它发的就是「最终图集」，空数组本来就代表用户清空了。

## 验证

- `pnpm exec vitest run server/test/video.test.ts`：23 个用例通过
  （新增 1 个，先按旧逻辑跑过一遍确认失败，再恢复修复确认通过）。
- 服务端 `tsc`、`check-undefined`、`git diff --check` 通过。

## 未验证

没有在真实片库上手点「清空图集」。该动作只写 `.img` 引用数组，不删文件，
刷新后图集会真的空掉（这是本次要的行为）。
