# 移除图片清理设计，换源改为集 id 迁移

## 背景

两处设计前提被用户订正：

1. **图片清理脚本没有必要**。设计 `06` 第四节规划了 `pnpm server cli images prune`（保留集合 = 系列图 ∪ 季图 ∪ 24h 内临时文件，其余删除）。前提是迁移后 `.img` 里会留下用户没绑定的孤儿文件。
2. **换源不是原地覆盖**。设计 `05` 3.2 原本推荐「文件名不变、`rename` 覆盖原文件」，理由是保住集 id。但换源后新文件来自新片源、文件名与哈希都不同，原地改名等于假装文件没换过；用户要求**保留新文件名并把旧 id 的绑定迁到新 id 上**。

## 真库核实（决定第 1 条能否直接删）

对 5 个库根逐一比对「库文件引用」与「`.img` 目录实际文件」：

```text
E:\动画 / G:\番剧 / H:\番剧 / I:\番剧 / F:\动画
108 系列，引用 112 条，磁盘文件 112 个
未绑定 0，引用缺文件 0，系列根目录残留图片 0
```

迁移脚本只搬移并改写已登记引用、不给未登记文件补引用（`migrate-library.ts` 的 `planImageMoves()`），真库执行后两者恰好一一对应，清理脚本没有任何可删对象；以后新增的未引用文件也能通过 `GET /series/:seriesId/images` 看见并手动绑定。因此清理不是「以后要用」，而是「不该存在」：它只会在用户不知情时删掉他自己拷进 `.img` 的图。

## 改动

### 1. 清理设计整体移除

- `.workbuddy/design/06-image-library-migration.md`：删除第四节（4.1 保留集合 / 4.2 行为 / 4.3 常驻与入口），后续章节前移一位；标题改为「图片库（`.img`）与迁移」；「为什么不能扫到就登记」的理由改为「选择器分不出已有图片与系列图集」；未引用文件明确为「保留，不自动回收」。
- `.workbuddy/design/04-security-review.md`：删除威胁表 T9（清理脚本误删）、限流表中「清理脚本（HTTP 触发）」一行、审计事件 `image.pruned`、以及「图片清理不提供 HTTP 接口」那条说明（前提消失）；确认令牌的消费者只剩「换源覆盖」。
- `.workbuddy/design/07-roadmap.md`：删除 P11 批次行与文档清单里的「图片清理 CLI」行。
- `.workbuddy/design/{02,03,05,08}.md`、`docs/modules/server/image-library.md`、`server/data/series.ts`、`server/test/video.test.ts`：去掉「由清理脚本回收」一类表述；解绑语义改为「只改引用，文件保留」。
- `shared/security-limits.ts`：删除 `prune: 1` 动作与「清理文件」文案。该动作从未有调用方，留着会让限流表看起来有一项待实现能力。
- `server/AGENTS.md`：限流上限表的枚举同步去掉「清理 1 次」。

### 2. 换源改为 id 迁移语义

`.workbuddy/design/05-download-upload.md` 3.2 重写为：

- 新文件保留片源原名（归一化后），与季内其它集重名时加序号后缀，不覆盖别的集、也不覆盖旧文件；
- 同一次库文件写入里删旧 episode 行、插新行（`title` / `sort` / `kind` 原样带过去）；
- 向 `<库根>/.data/idmap.json` 追加 `episodes: { old: new }` 并更新 `generatedAt`；
- 旧文件移入库根 `.trash/episodes/<时间戳>-<原名>`（点目录，扫描与接口都不进），不提供删除入口、不自动清理；
- 前端两条应用时机：响应里带回 `idMapPatch` 当场 `applyIdMap()`；其它设备下次启动由 `applyPendingIdMap()` 追平。两处都复用已有实现（`web/src/utils/idMigration.ts`、`GET /data/library/id-map`），不新增端点；
- 换源任务互斥靠 `.part` 存在检测（409），旧文件移动前先 `lstat` 再 `realpath` 拒绝符号链接。

`.workbuddy/design/07-roadmap.md` 新增 P8b 批次（依赖 P8 上传落位与已完成的 P13 id 重映射），并在排序理由里说明：换源复用上传的落位/校验/磁盘预检与 `id-map`，紧贴 P8 做；下载型换源等 P10 的落位钩子接同一条流程。风险表里「换源覆盖后 HLS 仍用旧分片」一行改为「换源后集 id 变化 → 播放进度失联」，缓解措施写明映射回传与 HLS 缓存清理。

`.workbuddy/design/08-id-scheme-and-migration.md` 3.3 的「视频文件改名 → id 变化」一行补上「换源走这条，必须写 id-map」。

## 行为变化与兼容性

- 运行时无行为变化：`prune` 从未实现，删除的是一条无人使用的限流登记项。
- 图片删除能力从设计里消失：`.img` 中的文件只增不减，需要清理时由用户在资源管理器操作（删后引用在下次扫描自动失效）。
- 换源尚未实现，本批只改设计，不涉及接口与前端。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- `pnpm exec vitest run test/server/{rate-limit,disk-space}.test.ts server/test/video.test.ts`：32 例通过（含「不自动登记 `.img` 文件」用例）。
- 真库引用/文件比对脚本（一次性，临时目录不外挂）结果见上。
