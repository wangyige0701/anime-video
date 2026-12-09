# 下载任务（任务表与手动刷新）

把磁力交给外部下载器之后的「记账」部分。引擎本身见 [download-engine.md](./download-engine.md)。

## 接口

| 方法   | 路径                               | 说明                                             |
| ------ | ---------------------------------- | ------------------------------------------------ |
| GET    | `/data/downloads`                  | 任务列表（不含磁力与写盘路径）+ 当前引擎是否可用 |
| POST   | `/data/downloads`                  | 创建任务（需已配置引擎）                         |
| POST   | `/data/downloads/refresh`          | **手动刷新**：把还在跑的任务问一次下载器         |
| POST   | `/data/downloads/:taskId/complete` | 手动标记已完成（下载器拿不到进度时的出口）       |
| POST   | `/data/downloads/:taskId/retry`    | 重试一次（仅失败且未重试过）                     |
| DELETE | `/data/downloads/:taskId`          | 取消并删除任务记录（不删文件）                   |

创建入参：

```jsonc
{
  "kind": "ingest" | "replace",
  "seasonId": "…",
  "episodeId": "…",   // kind=replace 必填，ingest 不能带
  "slotId": "slot-5", // 可选：绑定空集占位，只能和 ingest 一起用
  "magnet": "magnet:?xt=urn:btih:…",
  "title": "…"        // 仅展示，不参与命名
}
```

- `savePath` **不接受客户端传值**：一律取目标季目录，并过 `assertWritableDirectory()`。
- `kind=replace` 时会校验「集属于这个季」，两个 id 必须互相印证。
- `slotId` 会校验「占位存在于这个季」；落位时文件名**由占位生成**（`第 05 集 标题.ext`），
  并把官方标题/类型写进集、消费掉占位。占位在下载期间被删掉时文件仍然入库（退回原名），
  任务消息说明去向。规则见 [episode-slots.md](./episode-slots.md)。
- 同一 infohash 已有未结束的任务时返回 **409**。

## 没有后台轮询

进度**只在用户点「刷新」时**问一次下载器（`POST /downloads/refresh`），服务端不挂任何定时器。

这个取舍是有意的：定时轮询要连带维护进程重启恢复、TTL 判死、订阅者计数启停、空转开销，以及「定时器与请求同时跑」的竞态；而下载本来就是个「下完了自己点一下」的场景。省下来的复杂度换来的唯一代价是「进度不会自己动」。

因此进度条的语义是：**打开任务面板或在面板里点刷新时才更新**。前端不要假装它实时。

`refresh` 返回：

```jsonc
{ "sampled": 2, "failures": [{ "taskId": "…", "message": "…" }], "completed": ["…"] }
```

- 单个任务查询失败**不改任务状态**，只进 `failures`：下载器重启、登录过期都会让一次查询抛错，把这当成「下载失败」会让一个好好的任务因为一次抖动被判死；
- 下载器未配置时整个接口 **400**，不去逐个任务报错；
- `completed` 里是这个任务刚刚变成「下载完成」的 taskId，前端据此提示「可以入库了」。

## 入库（落位）

`refresh` 采样到 `completed` 后**顺手落位**：用户点一次刷新就得到「已入库」，不必再点第二个按钮。`complete` 与 `place` 两个手动入口走同一条路。

1. 在下载目录里找**刚下好的**文件：递归 3 层，跳过点开头的（`.!qB` / `.part`），扩展名命中白名单，`mtime` 晚于「任务创建时间 − 5 分钟」，候选取最大的。
   **不是「目录里最大的视频」**：季目录本来就有别的集，那样会认领错。
2. 容器签名（`file-type`）不认就拒绝——下载器也可能把别的东西改个后缀。
3. 文件名走 `normalizeEntryName()`。
4. `kind=ingest`：重名加 `-2`（多文件种子下到同一季很常见，报冲突只会让人卡住）；同卷 `rename`、跨卷 `copy → 校验大小 → 删源`。
   **源就在目标位置时什么都不搬**——下载器常把文件直接下在季目录里，把「自己占着这个名字」当成冲突会让每次落位都多出 `-2`。
5. `kind=replace`：复用上传那套换源（新文件落位 → 旧文件进 `.trash/episodes/` → 搬 `title`/`kind`/`sort` → 追加 `idmap.json`），返回的 `idMapPatch` 存进任务，前端可直接应用。
6. 成功：`state = done` + `placedEpisodeId`（换源还有 `idMapPatch`），`sourceId = mikan:<infohash>`。
7. 失败：**停在 `completed`** 并写 `message: 入库失败：…`。下载完成这个事实不该被落位失败覆盖，用户修好原因后点「入库」重试。

落位串行：同一时刻只允许一个任务做 rename / 跨盘拷贝。两个大文件同时跨盘拷会把磁盘打满、界面拖死。

## 状态机

```text
created → downloading → completed → placed → done
                    ↘ error（保留任务，可重试一次）
```

- `completed` 是「下载器说下完了」，`placed` 是「已经落进季目录并登记成集」。中间隔着找文件、跨卷拷贝、换源迁移，任何一步失败都停在 `completed`，用户可以重试落位而不必重新下载。
- `error` 只允许重试一次：重试解决「下载器抖了 / 配置刚补上」，不是「种子死了」。
- 失败的任务不能手动标记完成——先重试或放弃，否则记录会自相矛盾。

## 持久化

`downloads.json` 在应用数据目录（与 `settings.json` 同处，走 `Data` 的延迟写盘）。任务表是唯一事实：重启服务后记录还在，用户再点一次刷新就能接着看进度。

- 最多 32 条；满了先清掉已结束的（`done` / `error`）一半，仍满才 **429**。
- `progress` 存成两位小数并跳过「没有可观察变化」的写入：每 2 秒重写一份几乎相同的 JSON 只是在磨损磁盘。

## 广播

`download.progress`（已加进 `EVENT_TYPES`），每次任务状态变化发一条**单任务快照**：

```jsonc
{ "taskId": "…", "kind": "ingest", "state": "downloading", "progress": 0.42, "title": "…", "seasonId": "…" }
```

取消任务后记录已经删除，服务端额外发一帧 `{ "taskId": "…", "state": "removed" }`，前端据此删掉那一行。

## 未实现（P10 第四批）

- 前端：设置页「下载器」分组、季卡「交给下载器」、任务面板（进度 + 刷新 + 入库 + 取消）。
