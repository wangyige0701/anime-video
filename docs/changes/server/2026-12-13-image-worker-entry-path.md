# 修正发布态图片 worker 入口：按目录向上找，不写死层级

- 日期：2026-12-13
- 模块：server
- 类型：修复

## 背景

上一批把图片哈希移到独立 worker 时，入口是这样定位的：

```ts
path.resolve(moduleDir, '../image-worker.mjs'),   // 开发态
path.resolve(moduleDir, '../../image-worker.js'), // 发布态
```

开发态没问题（入口就在源码同目录）。发布态的问题在于 `moduleDir` 不是 `dist/server/src/library`——`vite` 会把调用方合进 `dist/server/chunks/**`，而 chunk 名里的 `~` 与控制器名会被当成路径分隔符，实际层级有三种：

```
dist/server/chunks/ImageController~web~server.js                      # 0 层
dist/server/chunks/common~controller/X.js                             # 1 层
dist/server/chunks/common~cli~controller/BangumiController~.../X.js   # 2 层
```

`../../image-worker.js` 只在 1 层成立。0 层会算到 `dist/image-worker.js`、2 层算到 `dist/server/chunks/image-worker.js`，都不存在，于是 `ensureWorker()` 把 `workerDisabled` 置为 true 并静默退回主线程——**接口不报错、产物不缺文件，只是批量下载封面时又在主线程上算了哈希**，正是这个 worker 想避开的场景。

## 改法

- `server/src/library/image-hash.ts`：抽出 `findImageWorkerEntry(fromDir)`，从起始目录逐级向上匹配 `image-worker.mjs` / `.js`，直到盘根。名字足够特殊，命中只会是这一个文件；找不到时每进程也只走一次（`workerInitialized` 守）。
- 不写死层数：实测已有 0/1/2 层三种，能再加一层就没意义了，逐级找对层级变化天然免疫。
- `resolveWorkerEntry()` 继续对 `moduleDir` 调用它，开发态仍优先 `.mjs`，行为不变。

## 验证

- 用真实产物复核：先 `pnpm --filter server build`，再对 `dist/server` 下**全部 19 个含 `.js` 的目录**（0/1/2 层混在一起）逐个调 `findImageWorkerEntry()`，`bad=0`——全部命中 `dist/server/image-worker.js`。修复前同一脚本 `bad=11`（11 个目录全部 MISS）。
- 打包产物 `dist/server/image-worker.js` 仍是 1.7KB、只 import `node:fs/promises` / `node:crypto` / `node:worker_threads`，没有因独立入口被拉进无关模块。
- 新增 `test/server/image-worker-entry.test.ts` 4 例：三种真实层级 + 直接打进产物根都能找到；开发态优先 `.mjs`；缺文件返回 `null`；5 层深的目录也能向上找到（层数不设上限）。
- `test/server/{bangumi-image-download,bangumi-image-fetch,image-prune,upload-slot}.test.ts` 共 29 例通过；`tsc --noEmit -p tsconfig.build.json`、`check-undefined`（577 文件）、`git diff --check` 通过。
- 未验证：发布态进程里真的走一次 `new Worker()` 的成功路径（需要生产服务跑一次封面下载；已用「产物目录逐个解析 + 打包产物 import 清单」代替）。

## 影响

- 发布态批量下载封面 / 迁移旧图时，哈希回到 worker 线程；worker 不可用时依旧静默回落，不改变任何接口契约。
