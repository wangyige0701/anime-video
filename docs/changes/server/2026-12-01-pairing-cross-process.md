# 配对状态跨进程刷新：CLI 生成的配对码服务端立即可见

- 日期：2026-12-01
- 模块：server
- 类型：修复

## 背景

配对码有两种拿法：网页「设置 → 客户端」走 `/pair/code`，或者终端执行 `pnpm server cli pair code`。后者是**独立进程**，它读写的是同一份 `pairing.json`。

`store.ts` 的状态缓存是一次性的：`sanitize` 之后 `state` 一直留在内存里。服务进程一旦读过配对状态（初始化校验、页面查过配对码、或者任何一次 token 校验），CLI 再写进去的新码服务端就**永远看不见**——用户在终端拿到 6 位数字，手机上输入后提示配对失败，且没有任何线索指向「服务端缓存是旧的」。

## 目标与取舍

**用文件 mtime 判断是否需要重读**，不引文件监听（`fs.watch` 在 Windows 上对 rename 语义不稳，且这里的事件频率极低，不值得常驻一个 watcher）。

**自己的写入同步更新 mtime 缓存**：`persist()` 完成 rename 后重新取一次 mtime，这样紧接着的 `ensureState()` 不会把自己刚写的内容再读一遍，正常路径没有额外 IO。

考虑过每次请求都重读文件（最省心），但 token 校验是每个受保护请求都走的路径，每次 stat + read 没必要；mtime 方案只在文件真被改过时才读。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server/src/pairing/store.ts` | `ensureState()` 按 mtime 决定是否重读；`persist()` 同步 mtime；`resetPairingStateCache()` 一并重置 | CLI 与服务进程共享文件 |
| `test/server/pairing.test.ts` | 新增「另一个进程写入的码能校验通过」用例 | 回归保护 |

## 实现要点

- `fileMtimeMs()` 读不到文件时返回 0，与「从未读过盘」的初始值一致，文件被删除后下一次调用会重建空状态。
- 重读走原有解析逻辑，坏文件仍按「没有任何配对」处理，不会因为一次写坏卡死。
- mtime 精度依赖文件系统（Windows 约 1ms）：同毫秒内的两次不同写入理论上可能漏检，实际场景是「人工在终端敲命令」，不构成风险；测试里用 `utimes` 显式推后 mtime 来稳定复现。
- 语义变化只影响「另一个进程改过文件」这一条路径，服务端自己生成码、校验 token 的流程完全不变。

## 行为变化与兼容性

- 终端 `pair code` 生成的码，服务端下一次请求即可校验，不需要重启服务。
- 反方向同理：CLI 的 `pair reset` 清空 token 后，服务端的下一个受保护请求就会拒绝，而不是继续用内存里的旧 token 列表。
- 配对码仍然是一次性的、5 分钟有效，没有放宽。

## 验证

- `pnpm exec vitest run test/server/pairing.test.ts`：11 条通过（新增 1 条）。
- 新增用例覆盖：服务端先缓存自己的码 → 外部进程写另一个码并推后 mtime → `getPairingSummary()` 看到新码的有效期、`consumePairingCode()` 接受新码并拒绝旧码。

## 关联文档

- `server/AGENTS.md` 的配对相关段落
- `docs/changes/server/2026-12-01-discovery-pairing.md`
