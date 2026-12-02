# 视频数据用例的夹具清理不再被一次失败带崩

- 日期：2026-12-02
- 模块：shared
- 类型：修复
- 涉及模块：server（测试夹具）

## 背景

`server/test/video.test.ts` 的 `Should handle video data correctly` 在 `finally` 里串联调用
`fs.unlink(testImagePath1)` → `fs.unlink(testImagePath2)` → 删 `temporary.webm` / `metadata.txt`，
整段包在 `try/catch` 里。只要其中一个文件已被前面的断言移走，`unlink` 就抛 `ENOENT`，被 `catch` 吞掉，
**后面的清理语句全部跳过**。

后果是夹具目录里留下 `temporary.webm`。它是合法视频扩展名，下一次运行扫描剧集时会多出一集，
于是 `expect(episodes).toEqual([...3 个 id])` 失败——失败点在文件的另一头，看起来像无关的回归，
实际只是上一轮的残留。

## 目标与取舍

清理必须「各删各的」：任何一个文件不存在都不影响其它文件。没有改断言，也没有改夹具布局，
避免为了测试方便去动生产代码。

## 涉及文件

| 文件                        | 改动                                                                | 原因                         |
| --------------------------- | ------------------------------------------------------------------- | ---------------------------- |
| `server/test/video.test.ts` | `finally` 改为 `Promise.allSettled` + `fs.rm(..., { force: true })` | 单个文件缺失不再中断整段清理 |

## 实现要点

`fs.rm` 带 `force` 时文件不存在不报错，`allSettled` 保证四项互不阻塞，也就不需要再套 `try/catch`
去吞异常——异常不再产生。

## 行为变化与兼容性

只影响测试：用例通过时行为不变；用例中途失败时不会再给下一次运行埋雷。

## 验证

- 手动造出残留（`temporary.webm`、`metadata.txt` 留在夹具目录）后运行，先确认旧行为会让用例失败，
  再改清理逻辑，`pnpm exec vitest run server/test/video.test.ts` 11 条通过，跑完目录里只剩 `1.mp4`、`2.mp4`。
- 全量 `pnpm exec vitest run`：82 文件 / 760 用例通过。

## 关联文档

- `docs/changes/README.md` 的「质量红线」（测试卫生）
