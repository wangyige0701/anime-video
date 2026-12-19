# 扫描清理后连续重编剧集 sort，避免无集号行从 13 开始

- 日期：2026-12-19
- 模块：server
- 类型：修复
- 涉及模块：server、web（仅同步文档结论）

## 背景

真实库中《判处勇者刑 惩罚勇者9004队刑务纪录》等季的 12 集全部没有 `episodeNumber`，但配置里 `sort` 保留着 `13..24`。原因是之前删除或改名旧文件后，`scanEpisodes()` 只从 `config.episodes` 删掉不存在的条目，剩余条目的 `sort` 原样保留；新集又按 `max(sort) + 1` 追加。前端没有集号时显示季内序号 `String(episode.sort).padStart(2, '0')`，于是集列表首行从 `13` 开始而不是 `01`。

## 目标与取舍

- 扫描清理完成后，把剩余配置按原 `sort` 升序排列并连续重编为 `1..N`，保持原有相对顺序。
- 只重编号 `sort`，**绝不自动补写 `episodeNumber`**：集号只来自官方同步或用户手动设置。
- 同时让同一轮扫描返回的 DTO 立即带上新序号：对仍在 `Episode.cache` 中的条目调用 `rewriteSort()`（写配置并失效字段缓存），没有实例的配置行直接赋值；最后把 `config.episodes` 与返回结果都按新顺序处理。
- 没有在读取/展示层硬算位置兜底：`sort` 是持久位置，历史空洞还影响拖拽目标位与排序队列，必须在扫描落库时收敛。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server/data/episode.ts` | `scanEpisodes()` 清理后按 `sort` 重排并连续重编为 `1..N`，返回按新顺序的实例 | 消除配置空洞，同轮返回的 DTO 与落盘一致 |
| `server/test/video.test.ts` | 新增 `Should renumber episode sort contiguously after stale gaps on scan`，构造 `sort=13..` 夹具并校验新文件追加、返回顺序、集号仍为 `undefined` 与落盘结果 | 覆盖真实故障路径与「不补集号」约束 |
| `server/AGENTS.md`、`web/AGENTS.md` | 记录扫描清理后会连续重编 `sort`、不补 `episodeNumber` 的结论 | 长期约束同步 |

## 实现要点

清理完 `config.episodes` 中不存在的条目后：

1. 取 `ordered = [...episodes].sort((a, b) => a.sort - b.sort)`；
2. 遍历 `ordered`，目标 `sort = index + 1`，不同时通过 `episodeById.get(entry.id)?.rewriteSort(sort)` 写回缓存实例（无实例时直接改 `entry.sort`）；
3. `episodes.splice(0, episodes.length, ...ordered)` 原地替换配置数组；
4. 返回值改为按 `ordered` 映射回实例，保证调用方拿到的数组顺序与新 `sort` 一致。

## 行为变化与兼容性

- 旧库中已有 `sort` 空洞在下次扫描（含启动自动扫描、手动刷新）时自动收敛，无需手工改库文件；已有连续 `1..N` 的季不受影响。
- 无 `episodeNumber` 的集从 `01` 开始显示；有集号的集显示不变。
- 不改变接口与配置文件结构，`episodeNumber` / `episodeNumberEnd` 的写入规则不变。

## 验证

- `pnpm exec vitest run server/test/video.test.ts server/test/episode-scan-priority.test.ts`：25 + 2 项通过，其中新增「Should renumber episode sort contiguously after stale gaps on scan」校验返回顺序为 `1.mp4..4.mp4`、`sort=[1,2,3,4]`、四个集号均为 `undefined`，落盘 `episodes` 的 `[path, sort]` 一致。
- `pnpm exec tsc --noEmit -p server/tsconfig.json --skipLibCheck` 通过。
- 真实库数据核对：损坏的季 12 集配置 `sort` 为 `13..24` 且集号为空，确认根因。

## 关联文档

- `server/AGENTS.md`（`Episode.getAllEpisodes` 扫描与回收）
- `web/AGENTS.md`（系列、季、集数据方案）
- `docs/modules/web/detail-episode-sort.md`
