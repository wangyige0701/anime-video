# 蜜柑搜索：按番剧补全全部字幕组、字幕组 tab、RSS 类型化

## 一、「为什么只有一个字幕组」

### 现象

抽屉里只出现一个字幕组（29 条），用户以为站点上就只有这一个组。

### 根因

抽屉默认用**整条季标题**当关键词，而蜜柑 `/RSS/Search` 是「标题包含关键词」的模糊匹配、且每个请求只给最近 100 条。
长标题（「乱世千金倪亚·利斯顿转生为娇弱千金的弑神武人华丽无双录」）只有命名习惯与它逐字一致的组能命中。
用同一部动画实测三组请求：

| 请求                                 | 结果         |
| ------------------------------------ | ------------ |
| `/RSS/Search?searchstr=<完整季标题>` | 29 条 / 2 组 |
| `/RSS/Search?searchstr=乱世千金`     | 79 条 / 5 组 |
| `/RSS/Bangumi?bangumiId=4058`        | 79 条 / 5 组 |

### 修法

搜索改成三步，**逐步降级**（任一步失败只影响「多几个组」，不让整个搜索失败）：

1. `/RSS/Search?searchstr=<关键词>`：关键词命中，顺带确定「搜的是哪部」；
2. 首条的条目页（就是点磁力时要抓的那页，命中 10 分钟缓存后不额外出网）：取 `bangumiId`；
3. `/RSS/Bangumi?bangumiId=<id>`：该番剧全部字幕组条目，按 hash 与第 1 步合并去重。

返回里新增 `bangumiId?` 与 `scopes: ['keyword' | 'bangumi']`，前端据此如实说明覆盖范围，
补全失败时只写「仅关键词命中」，不许声称「全部字幕组」。`ensureAllowedBaseUrl()` 从 `search.ts`
挪到 `config.ts`：`search.ts` 现在要调 `resolve.ts`，校验留在原处会成循环依赖。

## 二、字幕组 tab 与「记忆」

- 结果从「一条长列表按组排」改成**按组切 tab**（胶囊：组名 + 组内条数）。
- **记忆的组排最前、默认选中、带「上次」角标**，但它只是排序，**不过滤**——其它组照样能点开
  （用户原话：「记忆字幕组，但不是只显示一个」）。
- 重搜后选中项跟随结果集；记忆到得比首屏结果晚时，只要用户还没点过 tab 就把它让回默认选中；
  切 tab 时列表回到顶部。
- 排序与分组仍是 `utils/sourceList.ts` 的纯函数，新增 `orderGroupsByPreferred()`（有单测）。

## 三、标题必须说明数据源

- 抽屉标题：`从网络获取 / 从网络更换片源` → **`从蜜柑获取 / 从蜜柑更换片源`**；
  集卡片菜单与设置页提示文案同步；
- 正文新增一行「**数据源** 蜜柑 · mikanime.tv，已按番剧补全，5 个字幕组 / 79 条」。

## 四、解析层不再用 `unknown`

`parseMikanRss()` 之前是「XML 解析出来当 `unknown`，再用 `record/pick/text` 一层层鸭子类型取字段」。
现在按**真实响应**用 zod 声明结构（`rss > channel > item*`，`item` 单条是对象、多条是数组，文本字段
可能是 string / number / `{ '#text' }`），校验失败直接返回空列表，不再有 `as` 硬转。

夹具对齐真实响应：

| 夹具                                           | 来源                                                     |
| ---------------------------------------------- | -------------------------------------------------------- |
| `test/server/fixtures/mikan-search-real.xml`   | `mikanime.tv/RSS/Search` 原样裁剪（5 条 / 5 组，5.6 KB） |
| `test/server/fixtures/mikan-episode-real.html` | `/Home/Episode/<hash>` 原样片段（2.3 KB）                |

完整原始快照（85 KB RSS、27 KB 条目页）不入库，放在 `.cache/mikan/raw/`（`.cache` 已在 `.gitignore`），
取数/导出的排查脚本也放在 `.cache/mikan/`：`mikan-live-check.ts`（真实网络跑一遍、打印分组分布）、
`mikan-dump.ts`（导出 JSON 给 UI 调试当假上游）、`preload-config.ts`（补 `__APP_CONFIG__`）。

顺带修掉两个真实页面对不上的地方：

- **新版条目页没有 `/Home/PublishGroup/<id>` 链接**，字幕组只是 `字幕组：` 后的一段纯文本（中文还是
  数字实体）。旧正则取不到 → `publishGroup` 永远是 `undefined` → 「上次来源」只能靠标题前缀兜底。
  现在两种标记都认，取不到 id 时 `publishGroup = { name }`（`id` 缺省）。
- `rememberSource()` 原来写 `String(publishGroup.id)`，id 缺省时会落成字符串 `'undefined'`。改成
  `publishGroup?.id ? String(id) : ''`，组名匹配不再被脏值破坏。

## 注入防范：现状与库取舍

| 面              | 现状                                                                                                  | 结论                                                 |
| --------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| SSRF            | 接口只收 `providerId + hash`，地址一律服务端拼；设置被手改也在拼地址前校验                            | 不需要库，关键是**永远不接受 URL**                   |
| XXE / 实体炸弹  | `fast-xml-parser` 的 `processEntities: false`，只解预定义实体与数字引用、不递归                       | 已在用，够用                                         |
| XML 结构欺骗    | zod schema + 逐条合法性（hash / host / 长度）                                                         | 结构不对即空列表                                     |
| HTML 注入 / XSS | 服务端**不解析 DOM、不渲染、不回传 HTML**；前端 `web/src` 里 `v-html` / `innerHTML` 为 0 处，全走插值 | **不引入 `DOMPurify` / `sanitize-html`**：没有注入点 |
| 磁力协议注入    | `isValidMagnet()` 只认 `magnet:?xt=urn:btih:<40 hex>`                                                 | 前端赋值 `href` 前不再拼别的协议                     |
| 文本欺骗        | `plainText()` 去 C0/C1 控制字符与双向覆写（`U+202A~202E`、`U+2066~2069`），折叠空白并截长度           | 纯文本净化足够                                       |

等真要展示上游 HTML（如条目富文本简介）时再引 `sanitize-html`（服务端）/ `DOMPurify`（浏览器），
并且必须配 allowlist，不要用正则脱敏。

## 验证

- **真实网络**：`searchMikan('乱世千金倪亚·利斯顿转生为娇弱千金的弑神武人华丽无双录')` →
  `bangumiId=4058`、`scopes=['keyword','bangumi']`、**79 条 / 5 组**
  （黒ネズミたち 29、三明治摆烂组 20、未标注 11、ANi 10、三明治摆烂组&LoliHouse 9）。
- **UI（假上游 = 上面这份真实结果，1440×1000）**：标题「从蜜柑获取」；数据源行
  「蜜柑 · mikanime.tv，已按番剧补全，5 个字幕组 / 79 条」；5 个 tab，首组选中 29 条，点第 2 组 →
  选中态与列表一起切换（20 条），无页面错误。
- **记忆**：在第 2 组点「复制磁力」后关闭重开 → 该组排第一、带「上次」角标且默认选中；
  「上次来源：三明治摆烂组」。
- 单测：`mikan-rss`（13 例，含真实夹具）、`mikan-resolve`（13 例，含新版页面）、
  `mikan-search`（8 例，含补全成功/无番剧 id/番剧 RSS 失败三条降级路径）、`source-list`（8 例）。
