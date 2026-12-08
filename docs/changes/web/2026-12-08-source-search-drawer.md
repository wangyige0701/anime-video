# P9④ 前端「从网络获取」：按字幕组分组的搜索抽屉与磁力动作

- 日期：2026-12-08
- 模块：web
- 类型：功能
- 涉及模块：web（详情页入口、抽屉、工具函数、本机记录）、server（调用 P9②/③ 的接口）

## 背景

服务端已经能按季搜蜜柑、按需解析磁力。这一批把入口接到详情页：季标题行的「上传」改成
「新增」下拉（上传本地文件 / 从网络获取），网络路径是一个右侧抽屉：搜索 → 按字幕组分组 →
复制磁力或唤起 BT 客户端 → 记住这次用的是哪个组。

## 目标与取舍

- **一个入口，两条路径**：上传与网络获取都落在这一季上，季标题行只留一个「新增」下拉。
  两个并排按钮会把标题行变成工具条（此前已被用户指出过类似问题）。
- **打开就搜**：关键词默认季标题并自动搜一次——绝大多数场景是「给这一季找刚更新的那集」，
  不该让用户先点一次搜索。
- **磁力点击时才解析**：列表只有 hash；点「复制磁力 / 迅雷下载」才发解析请求。
  两个动作共用同一个解析中状态，同一行按钮互相禁用，避免连点并行请求。
- **不落库**：这一步只产出磁力字符串。真正的下载与落位留给 P10（下载引擎）或换源流程，
  所以抽屉关闭后不需要刷新详情页。
- **「上次来源」按系列存**：同一部动画的不同季通常追同一个组；按季存会让提示在换季时消失。

## 涉及文件

| 文件                                                           | 改动                                                                                            |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `web/src/api/source.ts`                                        | 新增：`searchSeasonSource()` / `resolveSource()` 与类型；搜索用 `Single.NEXT`（连点取最新一次） |
| `web/src/components/library/SourceSearchDrawer.vue`            | 新增：搜索框、分组列表、复制 / 唤起、上次来源、内联错误                                         |
| `web/src/utils/sourceList.ts`                                  | 新增：`groupSourceItems()`、`formatSourceSize()`、`formatSourceTime()`、`formatEpisodeLabel()`  |
| `web/src/utils/lastSource.ts`                                  | 新增：`readLastSource()` / `writeLastSource()`，键 `download.source.<seriesId>`                 |
| `web/src/utils/clipboard.ts`                                   | 新增：`copyText()`（`navigator.clipboard` + `execCommand` 回退）                                |
| `web/src/components/detail/DetailSeason.vue`                   | 季标题行「上传」→「新增」下拉；接入抽屉（`seriesId` 取 `season.seriesId`）                      |
| `test/web/source-list.test.ts`、`test/web/last-source.test.ts` | 分组/排序/格式化、本机记录读写与脏数据兜底                                                      |

## 实现要点

- **分组排序**：条目多的组在前；「未标注字幕组」永远最后（它是兜底桶）。组内集号降序，
  没有集号按发布时间降序，两者都没有的排最后。
- **体积**：KB / MB / GB 按量级选单位，**不复用磁盘的 `formatBytes()`**（那个固定 GB，
  657 MB 会显示成 0.6 GB）；合集条目给的是总大小，文案带「约」。
- **时间**：今年显示 `MM-DD HH:mm`，跨年补年份；解析不了给空串，不显示 `Invalid Date`。
- **集号**：补两位显示 `EP 08`；没有集号显示「合集 / 其它」，不是 `EP NaN`。
- **唤起客户端**：解析后点一个隐藏 `<a href="magnet:…">`，交给系统协议处理器。
  服务端不 `spawn`、前端不假定客户端；`source: 'hash'` 时额外提示「未取到 tracker」。
- **剪贴板**：优先 `navigator.clipboard`，局域网 http（非安全上下文）失败时回退
  `textarea + execCommand`；两者都失败才提示手动复制。
- **上次来源**：`settings` 表（`persistent`）键 `download.source.<seriesId>`；取不到
  `publishGroup` 时用标题前缀兜底并把 id 留空。读到的脏记录逐字段兜底，不是对象就当没有。
- 请求都带 `silentError: true`：错误由抽屉内联显示，避免全局浮层与抽屉各弹一次。

## 行为变化

- 季标题行的「上传」按钮变成「新增」下拉；上传流程本身没变。
- 「从网络获取」抽屉：打开即按季标题搜索；可改关键词重搜；结果按组展示；复制/唤起后会记住字幕组。
- 网络路径不写库、不建集：关闭抽屉后详情页不刷新。

## 验证

- `test/web/source-list.test.ts`（6 例）：分组顺序（含未标注兜底）、组内排序、体积单位、
  时间格式（今年/跨年/非法）、集号文案。
- `test/web/last-source.test.ts`（3 例）：按系列写入与读回、空 id 不写、脏记录兜底。
- `pnpm --filter web type-check`、`pnpm --filter web build`、`node scripts/check-vue-tags.mjs` 通过。
- **未验证**：抽屉的真实视觉与交互（没有起浏览器做截图回归），以及在装了迅雷的机器上
  `magnet:` 协议唤起的结果。手上有服务与片库时应补一次：搜索 → 复制 → 迅雷打开 → 回到抽屉看「上次来源」。
