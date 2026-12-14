# Bangumi 检索偏好迁到本地表并按范围分开

- 日期：2026-12-14
- 模块：web
- 类型：重构

## 背景

同步面板的检索条件（页数、成员关键词、自定义关键词、匹配说明）此前存在浏览器
`localStorage`，键是 `anime-video:bangumi-search:<seriesId>`，只按系列隔离：

- 同一个系列的系列页与季页共用一份，在季页改页数会改掉系列页的习惯；
- 季级检索接口没有成员关键词参数，但季页照样读到、照样展示候选（只有这一季自己的
  标题）、勾了不生效，属于「显示了但没用」；
- `web/AGENTS.md` 为此专门开了一条 localStorage 例外，与「本地数据统一走 `@/storage`」
  的规则长期并存。

## 改动

### 存储

- `storage/schema.ts` 新增 `bangumi_search` 表（`STORAGE_TABLE.bangumiSearch`），
  主键 `kind:id`，列 `kind`、`scopeId`（索引）、`searchPages`、`memberKeywords`、
  `customKeywords`、`matchHint`；`persistent: true`。
- `PLAYER_STORAGE_SCHEMA.version` 2 → 3：IndexedDB 只在版本变化时执行
  `onupgradeneeded`，不升版本老库里没有这个对象仓库。
- 引擎不需要改动：浏览器走 IndexedDB，壳内走原生 SQLite，`localStorage` 只由
  `LocalStorageStorageEngine` 在 IndexedDB 不可用时兜底。

### 读写模块

`utils/bangumiSearchPreferences.ts` 重写：

- 入参从 `seriesId` 换成 `BangumiSearchScope { kind, id }`，主键 `series:<id>` /
  `season:<id>`；
- 读写变成 `async`，走 `getStorageDatabase().table(STORAGE_TABLE.bangumiSearch)`；
- 读时逐项校验（页数范围、条数、长度、类型），越界回退默认值；
- 季级 `memberKeywords` 在读与写两侧都归一成空数组，**只在这一处**处理，
  调用方不再写 `if (kind === 'season')`；
- 旧的 localStorage 键与 `keyOf(seriesId)`、可注入 `storage` 的参数一并删除，
  不做迁移（按用户要求不考虑旧数据）。

### 面板接入

`useBangumiSync.ts`：

- `searchScope = { kind: scope.kind, id: scope.key }`，与进度事件同一个键；
- 四个 ref 先给默认值，`readBangumiSearchPreferences()` 完成后再回填；
- 回填那一轮用 `applyingPreferences` 挡掉 `watch`，否则刚读出来的值会被当成用户编辑
  再写一次；`preferencesReady` 之前一律不写，避免默认值覆盖上次保存的条件；
- 读取完成前用户已改过输入（`preferencesTouched`）：以用户输入为准，不覆盖，读完补存一次。

`SyncDialog.vue`：

- `keywordOptions` 季级返回空数组，浮层不再渲染「额外搜索的关键词」。
  `MatchStep` 复用同一个 `SearchScope`，说明页与匹配页的行为因此一致。

### 文档

- `web/AGENTS.md`：「本地存储」一节改为「`localStorage` 只是兜底引擎，唯一同步读取例外
  是主题」，删掉检索偏好这条例外；表清单补 `bangumi_search`；同步章节改成按范围各存一行。
- `docs/modules/web/storage.md`：表结构表补齐 `collect_state` / `history_state` /
  `bangumi_search`，说明 `kind:id` 的隔离方式与 `persistent` 范围。
- `docs/modules/web/bangumi-sync.md`：搜索范围一节补持久化位置、异步回填与季级无成员关键词。
- 顺带修掉一处过期描述：首页筛选状态写的是 `settings` 表，不是 `localStorage`。

## 验证

- `test/web/bangumi-search-preferences.test.ts` 重写：系列与季各存一行互不覆盖、
  季级成员关键词被丢弃、落盘越界值回退默认、不同范围互不影响。
- `pnpm --filter web type-check`、`check-undefined`、`check-vue-tags` 通过。
- 真实页面（`127.0.0.1:3021`，Edge）：
  - IndexedDB `anime-video-storage` 版本升到 3，`bangumi_search` 出现
    `series:dd03e2…`（pages 4、members `["续作"]`）与
    `season:a01df8…`（pages 2、members `[]`）两行，互不覆盖；
  - 系列页写入 4 页后打开对话框显示「搜索范围 4 页」，改成 2 页关闭再打开显示
    「搜索范围 2 页」，`matchHint` 与成员关键词保持原值（回填没有冲掉条件）；
  - 季页说明页不出现独立搜索范围行（`scope-row` 只对系列级渲染），与既有设计一致；
  - 无 console / page error。

## 未覆盖

- 季级没有在真实页面上执行匹配（会请求 Bangumi），季级浮层的分组隐藏由
  `keywordOptions` 为空 + `SearchScope` 的 `v-if` 保证，未做端到端点击验证。
- 旧 localStorage 里的 `anime-video:bangumi-search:*` 键不会主动删除，只是不再读取；
  用户明确要求不考虑旧数据，不做迁移。
