# 换源支持「用本季已有文件」：迅雷下载完后的落点

- 日期：2026-12-13
- 模块：web/server
- 类型：补功能

## 背景

用户的实际流程是：集「更多 → 从蜜柑更换片源」→ 抽屉里点「迅雷下载」→ 外部客户端下完 → 回到应用，**没有任何手段把新文件与这一集关联起来**。刷新系列只会看到「多出一集」：旧片源还在，新文件以独立一集出现，两份文件并存。

根因是「迅雷下载」只把 magnet 交给系统协议处理器（`SourceSearchDrawer.openMagnet()`）：服务端不建任务、不记目标集、不监视任何目录，所以下载完成对应用完全不可见。以前只有两条路：

1. 配 qBittorrent / aria2，用「交给下载器」——任务里记着 `savePath = 季目录`，下完点「刷新进度」自动落位；
2. 用「更换片源（上传）」，把文件重新上传一遍——等于再拷一份。

两条都不符合「迅雷已经下好了、文件就在季目录里」这个前提。

## 改法

### 服务端

- 新增 `POST /data/season/:seasonId/episodes/:episodeId/replace-local`，只收 `{ name }`（**文件名，不收路径**）。路径由 `seasonId` 反查季目录再拼。
- `server/src/upload/replace.ts` 新增 `replaceEpisodeFromSeasonFile()`，复用 `replaceEpisodeWithFile()`：校验容器 → 旧文件进 `.trash/episodes/` → 扫描装配 → 搬 `title`/`kind`/`sort` → 追加 `idmap.json`。
- 校验四条：必须是季目录**第一层**的普通文件（`basename` + `lstat`）、扩展名在白名单、容器签名可识别、不能是目标集自己。
- **文件名保持原样**，不套 `normalizeEntryName()`：真实下载名常带全角斜杠（`[简／繁]`），NFKC 后会被判非法，但这些文件已在磁盘上、本来就合法；改名只会让用户在自己的目录里找不到文件。源即目标时不搬也不判冲突，集 id 因此保持不变，`idMapPatch` 的 `old→new` 指向的正是这个文件。
- **鉴权与上传换源同一档**：`middlewares/local-only.ts` 按「`POST /data/**`」整表拦截，只有本机或管理码配对的管理权限能调；`test/server/local-only.test.ts` 补了这条路径的用例。

### 前端

- 集「更多」菜单第二项「用本季已有文件换源」（`replace-local`）：候选取 `season.episodes` 里除目标集外的文件（`fileNameOf()` 取文件名，DTO 的 `path` 是绝对路径），面板是 `ReplaceSourceDialog`。
- 默认不选中，未选中时「替换」按钮禁用——误点会把不相干的集换掉。
- 成功后与上传换源走同一条收尾：`emit('replaced', result.replace)` → 系列详情页 `applyIdMap()` + 重取系列；**季详情页原来没接 `@replaced`**（只有 `@play`），这次一并补上：应用映射、关掉正在播的旧集、重取这一季。
- 抽屉在换源模式下常驻一条后续说明（`.follow-up`），「迅雷下载」点击后的提示也改为「下完放进季目录 → 该集『更多 → 用本季已有文件换源』选中它」，不再只是一句 tracker 警告。

## 验证

- `test/server/replace-local.test.ts`（临时库 + 真实文件）：旧文件进 `.trash/episodes/`、新文件不搬、旧 id 映射到新 id、标题与特别篇标记保留、位置跟着旧集走；选自己换自己、`../`、子目录、`.hidden`、非视频扩展名、不存在的文件全部拒绝。
- `test/server/local-only.test.ts` 新增 1 例：`POST /data/season/1/episodes/abc/replace-local` 在写操作规则内（手机/只读设备 403），读集列表不受影响。
- Playwright（真实库、拦截落位请求）：菜单三项顺序正确；对话框列出 9 个候选、默认未选中、「替换」禁用；选中后启用；请求体 `{ name: "[Nekomoe kissaten][…][01][1080p][JPSC].mp4" }`，URL 带正确的 season/episode id；换源抽屉的后续说明渲染正常；0 console error（拦截返回的 400 是测试栅栏，不是真实失败）。
- 未真实落位用户文件：会移动/回收真实视频，只做了拦截验证；落位逻辑由临时库用例覆盖。
