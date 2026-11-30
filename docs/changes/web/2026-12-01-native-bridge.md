# 原生桥垫片：壳内启用 SQLite、截图与常亮

## 背景

安卓壳（`android/`）用 WebView 直连电脑上的服务，页面代码不变。但有三件事在 WebView 里不可靠或不理想：

- 观看进度存在浏览器 IndexedDB，卸载重装就没了，也不方便壳侧清理；
- `navigator.clipboard.write` 在部分 ROM 上直接失败，截图存不进相册；
- `navigator.wakeLock` 会被省电策略忽略，播放中熄屏。

三条都不该改业务代码，所以在框架层加一个桥垫片：壳在时走原生，壳不在时退回浏览器 API。

## 改动

### `src/native/bridge.ts`（新增）

- `getNativeBridge()`：浏览器里返回 `null`，调用点据此走回退。
- `callNative(fn)`：统一的调用与解析，桥返回的字符串不是 JSON、方法抛异常、方法缺失，一律返回 `null`。
- 方法**扁平声明**（`dbExec` / `dbQuery`，不是 `database.exec`）：`addJavascriptInterface` 只暴露带注解的方法，返回对象拿不到。
- 返回约定 `{ ok, ... }` 而不是抛异常：跨桥抛出的 Java 异常在 JS 侧只剩一段无法识别的文本。

### `src/storage/engines/native-sqlite.ts`（新增）

`StorageEngine` 的原生实现，只拼 SQL 与参数：

- 建表直接用 `schema-parser` 生成的 `sql`，两端共用同一份 DDL；
- 写用 `INSERT OR REPLACE`：Android 内置 SQLite 在 API 30 以下低于 3.24，没有 UPSERT，代价是每次写全列；
- 批量写入合成一次跨桥调用，由壳侧开事务；
- 值映射按 schema 列类型：`json` 列 `JSON.stringify`、`boolean` 转 1/0、缺失的非可选列补默认值（`NOT NULL` 约束下用 `null` 会整条失败）。

### `src/storage/index.ts`

`createDefaultDatabase()` 增加原生分支：桥提供了数据库能力时先用 SQLite，**打开失败不抛**，继续走 IndexedDB / localStorage——桥不可用就白屏是不可接受的。

### `src/player/platform/clipboard.ts`

`writeImage()` 先走桥（`saveImage(base64)`，顺带进相册），失败或桥不存在再走 `navigator.clipboard`。`isImageSupported()` 在桥存在时直接返回 true。

### `src/player/platform/lifecycle.ts`

`keepAwake()` 先走桥的 `keepScreenOn`；桥拒绝时退回 Wake Lock。两条路互斥：切到原生后释放已有唤醒锁，反之亦然。

## 测试

`test/web/native-bridge.test.ts` 16 条：桥缺失 / 非 JSON / 抛异常、SQL 生成与列顺序、JSON 与布尔编码、读取解码、
批量删除占位符、桥失败抛错、未定义表、剪贴板优先走桥与失败回退、常亮走桥与拒绝回退。

## 影响

普通浏览器行为完全不变（`window.__APP_NATIVE__` 不存在）。壳内首次启动会在原生 SQLite 里重新建表，与浏览器端的
IndexedDB 互不影响——各端各存，本来就不跨设备同步。
