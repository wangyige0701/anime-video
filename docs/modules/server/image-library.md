# 图片库（`.img`）与统一图序

- 状态：当前实现。扫描、引用写入与统一图序已就绪；选择器/上传界面在后续批次。
- 代码入口：`server/data/series.ts`（`filterImageRefs` / `resolveImageRefs` / `getImageLibrary` / `updateImageOrder`）、`server/data/season.ts`（`updateImages` / `writeImageOrder`）。
- 相关：`server/AGENTS.md`「Series 扫描与整理」「合并组的跨系列排序」、`docs/changes/server/2026-12-06-image-library-and-order.md`。

## 布局与引用规则

```text
系列目录/
├── .img/                 # 全系列唯一图片存放处
│   ├── cover.jpg              # 用户原有图片（迁移后保留文件名）
│   └── c414cd0e204de974.jpg   # 下载 / 上传图：内容哈希命名
└── 季目录/
```

- 配置只存引用名 `".img/<文件名>"` 与 `sort`；对外 DTO 是拼好的绝对路径。
- 引用必须是 `.img/` 的**直接子文件**：绝对路径、`../`、子目录、系列根目录旧引用一律无效。
- `.img` 是点目录，`Season.getAllSeasons()` 会跳过，不会变成季。
- **旧名迁移已完成一次**：历史上图片以 `bgm-<条目>-<尺寸>.jpg` / `upload-<hash>.jpg` 命名，2026-12 用一次性脚本（已删除）把 5 个根、108 个系列的 278 条引用统一改成内容哈希名，并同步改写、校验了 `mergedImageOrder`（跨库键按「前缀 + 相对路径」全局映射）。此后新写入的图片一律走哈希命名，不再产生旧格式。没有被引用的旧文件不在迁移范围，由「零引用图片清理」处理。

- **Windows 下 `.img` 带隐藏属性**：与 `.data` 一样只防误触（不是安全边界）。`ensureImageDir()`（新建系列）与 `ensureHidden()`（写入、列图片、创建上传目录）都会补，进程内缓存后每个目录只跑一次 `attrib`；`.data` 由启动流程逐个根目录 `markHidden()` + `ensureDataDir()` 复核。两边的目录名都来自 `shared/library-dirs.ts`，不再各处写死。老数据由一次性脚本 `attrib +h` 批量补齐，脚本用完即删。点目录在 Linux 上本身就是隐藏的，不需要额外处理。
- **哈希在独立 worker 里算**：`src/library/image-hash.ts` 的 `hashImageBuffer()` / `hashImageFile()` 优先发给 `src/image-worker.mjs`（只做分块读盘 + sha256，开发态直接加载源码，发布态由 vite 打包成 `dist/server/image-worker.js`），worker 不可用（入口缺失、启动/运行失败）时当场回落到主线程同实现。图片命名是内容哈希，批量下载或迁移几十上百张时主线程不能被摘要计算拖住。
- **worker 入口按目录向上找，不写死相对层级**：`findImageWorkerEntry()` 从当前模块目录逐级向上匹配 `image-worker.mjs` / `.js`。发布态调用方被拆进 `dist/server/chunks/**`，chunk 名里的 `~`、控制器名会变成用 `/` 隔开的目录层（实测 `chunks/*.js`、`chunks/<组>/*.js`、`chunks/<组>/<组>/<组>/*.js` 三种），写死 `../..` 只有一种成立，其余会静默退回主线程。每进程只解析一次（`workerInitialized`），找不到就永久回落。
- 图片文件改名等于「旧引用失效」：与改造前「改名即新图」一致。

## 扫描只清失效、不新增

`resolveSeriesConfig()` 对 `Series.images` 只做两件事：丢掉不合法/文件已不存在的引用，按 `sort` 排序。**不枚举 `.img` 新增引用，也不写盘**。

原因：一旦 `.img` 的每个文件都自动进 `Series.images`，① 季图会同时出现在系列图里；②「未绑定」这个状态永远不存在，选择器里「已有图片」与「系列图集」就变成同一个集合，用户无法只挑自己想要的图。

未引用文件通过 `GET /series/:seriesId/images` 暴露（枚举目录），图片选择器的「已有图片」用它，因此不自动登记也不会「看不见文件」。

`filterImageRefs()` 先做纯字符串的格式、去重与扩展名过滤，再用一次 `readdir(.img, { withFileTypes: true })` 批量确认候选是否存在（`.img` 缺失或不是目录直接返回空），不再为每条引用单独 `access`；普通项以目录列表为准，符号链接项仍走 `access` 保持断链无效，权限等列目录异常回落到逐条 `access`。输出保持入参顺序去重。

## 写入接口

| 方法  | 路径                                       | 语义                                         |
| ----- | ------------------------------------------ | -------------------------------------------- |
| `GET` | `/data/series/:seriesId/images`            | `.img` 文件 + 大小 + 是否被系列/哪些季引用   |
| `PUT` | `/data/series/:seriesId/images/:operation` | 系列图集 `add/remove/set`，入参 `.img/` 引用 |
| `PUT` | `/data/series/:seriesId/images/order`      | 统一图序，入参绝对路径，返回落库顺序         |
| `PUT` | `/data/season/:seasonId/images`            | 季图集覆盖，空数组 = 解绑                    |

`GET /data/series/:seriesId/images` 返回的是磁盘文件名清单，消费方只有电脑端的图片选择器与新建抽屉，因此标了 `@AdminOnly()`（只给本机与管理设备）；只读设备仍然能通过图片流接口看已引用的图片。

- 系列图集 `add` 幂等、过滤不存在项；季图集是**覆盖语义**：任何不存在/不在本系列 `.img` 内的引用整次 400，不静默丢项（否则面板里排好的顺序会少图）。
- 落库前**不要 `path.basename()`**：会把 `.img/cover.jpg` 截成 `cover.jpg`，表现为拖动后图片消失。`imageRefOf()` 是从绝对路径回到引用的唯一入口。
- 图片文件不因解绑而删除，也**没有自动回收**：`.img` 里的文件名是用户资产，运行时（解绑、扫描、同步）永远不会顺手删。唯一的删除入口是设置页「图片清理」的显式「扫描 → 确认」，见 [image-prune.md](image-prune.md)。
- 图片流路由 `ImageController.getImage()` 的路径注入 `checkDirectory()` 一次 `stat` 同时判存在/普通文件并返回 `{ path, size }`，响应直接使用该 size，不再对同一路径重复 `stat`。

## 统一图序

系列详情页可见图片 = 系列图 + 每个季图 + 合并成员图。`PUT /images/order` 接收**完整顺序**（绝对路径），数据层：

1. 构池：合并组内每个系列的 `images` + 它们的每个季的 `images`；
2. `applyExplicitOrder()` 按入参排序，未知/已删除路径跳过；
3. 写回主系列 `mergedImageOrder`（存图序键，可见实体数 > 1 时才写）；
4. 写回每个系列自己的 `images` 子序（引用 + sort）；
5. **写回每个季自己的 `images` 子序**。

第 5 步是本次最容易漏的一处：只写 `mergedImageOrder` 时，拖到最前的季图在合并上下文里正确，但离开详情页（季详情、下次扫描）就回到旧顺序。

**子序不能从去重后的顺序反推**：`applyExplicitOrder()` 按路径去重，同一张图既是系列封面又是季封面时只会留下先出现的 owner。写回时按「最终名次 + 实体自己的引用集合」排序（`rank` 表，未入序的排末尾），否则另一侧的引用会被静默写成空数组——季封面在系列也引用同一张图时直接消失。

脱离合并时（`Series.detachSeries`）主系列的 `mergedImageOrder` 要同时清理成员的**系列图与季图**；只清系列图会留下指向成员季图的键，脱离后 DTO 仍能解出这些图，重新合并时还会带旧位置复活。

`PUT /series/:seriesId/merge/images` 保留为兼容别名，新代码走 `/images/order`。

## 封面回落（后续批次实现）

- 首页系列卡片：`Series.images[0]`，为空时取第一个有图的季的首图（新建系列的图绑在季上）。
- 首页季卡片：季图集首张 → 系列首图 → 同系列任一有图季首图 → 占位。
- 系列详情页轮播：并集去重后应用 `mergedImageOrder`，其余按「系列在前、季按 sort、季内按图片 sort」追加。
- 章节与实现落点见设计 `06` 第五节；回落规则必须在数据层（`entryOfSeries`）收敛，不要在前端各算一遍。
