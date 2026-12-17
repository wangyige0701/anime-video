# 自动集扫描状态代次隔离：旧轮次完成不覆盖新一轮的结束标记

- 日期：2026-12-18
- 模块：server
- 类型：修复
- 涉及模块：server（数据层自动集扫描优先级）

## 背景

上一提交为详情页等待集结果增加了自动集扫描提权：`Season` 用 `episodeScanSettled` 表示当前自动集扫描是否已有结果，`episodes` getter 在未结束时调用 `Episode.prioritizeAutomaticScan()`，把仍在排队或尚未入队的本季扫描提到队首。

复核发现一个时序漏洞：`invalidate()` 在旧一轮集扫描尚未结束时会用 `startEpisodeScan()` 重启新一轮；旧轮次的 Promise 仍可能稍后完成，它的 `.then` 回调会把 `episodeScanSettled` 置为 `true`，从而误把新一轮扫描标记为已结束，导致新一轮还在排队时不再被 `episodeScanSettled` 触发提权。结果本身不受影响（`episodePromise` 指向新一轮），但详情页等待时的队列优先级会失效。

## 目标与取舍

- 只有当前最新一轮自动集扫描可以改写 `episodeScanSettled`；旧轮次无论成功或失败都不得影响新一轮的提权判断。
- 用递增代次号比较，不改动原有 Promise 缓存结构与 `episodePromise` 指向，也不改变 `invalidate()` 重启扫描的既有行为。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server/data/season.ts` | 新增 `episodeScanGeneration`，`startEpisodeScan()` 每次递增并捕获代次，完成/失败回调仅在代次仍为最新时设置 `episodeScanSettled`。 | 隔离被替换的旧扫描轮次对提权状态的迟到写入。 |
| `server/test/episode-scan-priority.test.ts` | 新增 2 个用例，用真实自动扫描队列验证排队中提权与尚未入队提前提权都排到队首。 | 固定提权队列行为，防止后续改队列结构时回归。 |

## 实现要点

`startEpisodeScan()` 每次调用先 `this.episodeScanSettled = false`，再取 `const generation = ++this.episodeScanGeneration`。扫描 Promise 的成功与失败回调都判断 `this.episodeScanGeneration === generation` 后才写 `episodeScanSettled = true`；旧代次完成时既不写标记也不吞错误，仍向等待它的调用方传递原结果或异常。下一轮 `startEpisodeScan()` 已同步递增代次，因此旧轮次完成不会覆盖新一轮状态。

## 行为变化与兼容性

- 对接口、DTO、扫描结果、持久化与并发上限均无变化；只修正提权状态标记的时序。
- 强制 `getAllEpisodes()` 仍不受队列限流；自动扫描仍按 4 并发排队，已完成扫描不会因提权重扫。

## 验证

- `pnpm exec vitest run server/test/episode-scan-priority.test.ts server/test/video.test.ts`：2 个新用例 + 24 个既有用例通过。
- `pnpm exec vitest run server/test`：17 个文件、178 个用例通过。
- `npx tsc -p server/tsconfig.json --noEmit --skipLibCheck`、`npx tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过（类型检查按新规范只查项目源码，不跑 `node_modules` 声明）。
- `git diff --check -- server docs AGENTS.md` 通过。

## 关联文档

- `server/AGENTS.md`「Season 与 Episode 扫描」
- `docs/changes/server/2026-12-17-scan-priority-and-save-flush.md`
