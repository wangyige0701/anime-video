# 本地存储写入前置纯数据化（修复筛选状态无法持久化）

## 现象

首页的筛选方式、排序方式（以及本次新增的展示方式）选完刷新后全部回到默认值。**不是新功能的问题**：`sortMode` 在改动前也存不下来，只是没人注意。

## 根因

`StorageTable` 把待写行交给 IndexedDB 时抛 `DataCloneError: [object Object] could not be cloned`。

- 调用方常把响应式数据直接递进来，`ref([]).value`、`reactive()` 都是 Proxy，结构化克隆不接受 Proxy。
- 异常被 `writeKeys()` 的 `catch` 当作「写入失败（例如磁盘忙），稍后重试」吞掉，于是 `set()` 仍然 resolve，调用方看到的是「保存成功」。
- 重启后读回来的是空值 → 表现为「设置不生效」。

首页筛选的 `snapshot` 里 `types` / `statuses` 是 `ref([]).value`，正好命中这个坑。

## 改动

`web/src/storage/database.ts` 增加 `toPersistableRow()`：`writeKeys()` 在交给引擎之前把每行 `JSON.parse(JSON.stringify(row))` 一次。

- schema 里所有列都是 JSON 类型，localStorage 引擎本来就序列化一次，两个引擎行为因此一致；
- 序列化失败（循环引用）时退回原始行，让该引擎自己报错，不静默丢整批；
- 收在存储层而不是逐个调用方，避免下一个人继续踩同一个坑。

## 验证

- 新增 `test/web/storage-write.test.ts`：用「写入前先 `structuredClone` 一次，失败即计入 `failures`」的假引擎复刻 IndexedDB 的约束，断言 Proxy 行落盘后是纯数据、能被新数据库实例读回。
- 真机演练（Edge + playwright）：切到「按季」→ 刷新两次 → 仍是按季、分割线文案仍是「个条目」；排序切「名称」→ 刷新后仍是名称。
