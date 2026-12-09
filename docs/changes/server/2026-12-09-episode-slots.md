# 空集占位：按 Bangumi 剧集先摆位置，再把上传/下载的文件绑上去

## 背景

用户提出一个构想：新增季之后，能不能先把 Bangumi 上已有的剧集「摆」出来（即使本地还没有
文件），之后再把上传或下载的文件绑到对应的那一集上 —— 前提是「以 Bangumi 存在的集数为准，
不要自己猜」，并且能删掉不打算下载的空集。

改造前的数据模型只有「集 = 磁盘上的文件」一种东西：`Episode.getAllEpisodes()` 每次扫描目录
重建集列表，还会把配置里磁盘上不存在的集删掉；集 id 由文件名派生。所以「空集」无处可存。

## 做了什么

1. **占位是自己的东西，不是集**：季配置新增 `slots`（`{ id: slot-<集号>, number, title, kind }`）
   与 `dismissedSlots`（删掉的集号，再同步不补回来）。DTO 只暴露 `slots`；占位不进程
   `episodes`、不进播放列表、没有文件。
2. **集号只来自 Bangumi 正片剧集**：`numberOfficialSlots()` 取 `type=0`，`sort=0` 的第 0 话保留，
   split cour（一季多条目）按播出顺序递推成连续集号，特别篇不占位。
3. **三个补齐入口**：新建系列/新建季（带条目）自动补（失败只进 `warnings`，不阻断创建）、
   季标题行「新增 → 按 Bangumi 补齐集数」、手工改配置（归一化接住脏值）。补齐只做加法。
4. **占位自动消失**：绑定落位后服务端 `consumeSlot()`；文件出现在季目录（手工拷贝等）时
   扫描按文件名集号清掉被覆盖的占位。
5. **绑定是确定的**：落位文件名由占位生成（`第 05 集 <官方标题>.<ext>`），不用下载器/用户给的名字
   —— `[组名] 作品 - 00.mkv` 会被解析成第 0 话，用户就会看到「第 5 集还是空的，却多出一集 0」。
   落位后写官方标题/类型/`sourceId`（`mikan:<infohash>` 或 `upload`），再消费占位。
6. **删除占位**：`DELETE /data/season/:seasonId/slots/:slotId`，集号进 `dismissedSlots`，
   二次确认文案写明「再补齐也不会补回来」。
7. **前端混排**：`web/src/utils/seasonTimeline.ts` 把真实集与占位按集号混排，**没有占位时原样返回**
   （已有季的显示顺序是用户拖出来的，不许动）；有占位时整季隐藏集拖拽手柄。
8. **只做电脑端**：占位「补文件」与季标题行「新增」都用 `desktopEditable = useEditable() && !useCompactLayout()`，
   手机与窄屏连按钮都不渲染 —— 除了产品约束，这两个按钮在季标题行里，手机上会把标题顶成两行。

## 顺带修的既有缺陷

- `finalizeVideoUpload()` 里 `if (!episode.sourceId)` 判断的是个 Promise（异步 getter），恒为假，
  所以本地上传的集 `sourceId` 从来没写成 `upload`。改成 `await` 后判断。
- `reloadSeriesAfterUpload()` 之前调 `getSeriesDetail()` 命中缓存，新集不会出现在列表里；
  改为 `refreshSeries()`（失败回退缓存）。占位绑定后必须能看到那一集。

## 兼容

- 占位是纯新增字段，老的季配置读进来 `slots` / `dismissedSlots` 缺省为空数组，不需要迁移。
- 没有占位的季：渲染、拖拽、同步、上传、下载、播放全部走原路径（`buildSeasonRows` 原样返回）。
- 新建季时多一次拉剧集的请求（约 1 次分页请求），失败只产生 warning，创建照常成功。

## 验证

- 单测：`test/server/episode-slots.test.ts`（11 例）、`test/server/upload-slot.test.ts`（3 例）、
  `test/server/downloads.test.ts` 新增 3 例、`test/web/season-timeline.test.ts`（6 例）；
  全量 139 文件 / 1317 例通过。
- 真实浏览（Edge + playwright-core，临时库、临时数据目录）：
    - 12 个占位按集号显示，标题行「共 12 集，待补 12 集」；
    - 第 5 集上传一个 `ftyp` 头 mp4（原文件名故意不用集号）→ 落成 `第 05 集 不速之客.mp4`，
      集标题 = 官方标题，`sourceId = upload`，占位变 11 个；
    - 删除第 12 集占位 → 二次确认、行数 11、库文件里 `dismissedSlots: [12]`；
    - 手机宽度（390）实测：新增入口 0 个、占位按钮 0 个，桌面 1 个 / 10 个；
    - 无占位的季：3 集原顺序、拖拽手柄仍在、标题「共 3 集」。
- 已知限制：这台机器到 `api.bgm.tv` 不可达（`curl` 超时），所以「新建季自动补占位」的真实网络
  链路只验到了失败分支（warning + 空 `slots`），成功分支由单测（mock 的官方剧集）覆盖。

## 主要文件

- 服务端：`types/videos.d.ts`、`server/data/{season,episode}.ts`、`server/src/library/{slots,create}.ts`、
  `server/src/integrations/bangumi/sync.ts`、`server/src/schema/{download,upload}.ts`、
  `server/src/downloads/{create,place,store}.ts`、`server/src/upload/{session,complete}.ts`、
  `server/controller/{Season,Upload}Controller.ts`、`shared/{episode-number,security-limits}.ts`
- 前端：`web/src/utils/seasonTimeline.ts`、`web/src/components/detail/DetailSeason.vue`、
  `web/src/components/library/{UploadVideoDialog,SourceSearchDrawer}.vue`、`web/src/data/season.ts`、
  `web/src/api/{season,download}.ts`、`web/src/views/[seriesId]/[name].vue`、`web/src/@types/upload.d.ts`
- 文档：新增 `docs/modules/server/episode-slots.md`，同步 `downloads.md`、`upload.md`、
  `docs/modules/web/season-detail.md`、两份 `AGENTS.md`
