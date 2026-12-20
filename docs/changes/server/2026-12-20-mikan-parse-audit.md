# 蜜柑数据源解析全面复查：parse5 DOM、码位状态机与逐条容错

- 日期：2026-12-20
- 模块：server
- 类型：修复

## 背景

对 `server/src/integrations/mikan/` 做完整复查，目标是让解析对整份数据源通用，而不是针对某一条真实标题打补丁。复查以 2026-12-20 真实快照（`mikanani-search-zh.xml`、`bangumi-3883.xml`、`bangumi-page-3883.html`、`sub-6/202/614/615/370.xml`、条目页快照）核对，发现并修复以下问题：

1. **条目页仍在用正则扫 HTML**：`magnet` / `PublishGroup` / `bangumiId` 靠 `match` 原始 HTML，会被注释、`<script>`、`data-href` 之类的同名文本干扰，也不支持单引号/无引号属性与 HTML 实体解码；`bangumiId` 的 `/Home/Bangumi/<id>/` 第一次出现还可能落在推荐位上。
2. **前缀状态机用文本字面量比较，且 40 字上限有 off-by-one**：`[${'组'.repeat(40)}]` 被误拒（循环条件 `cursor - start < 40` 在检查闭括号前就退出），按 UTF-16 单元计数还会把代理对拆成两个；括号与空白判断靠源码里的字符字面量。
3. **RSS 一条坏 item 连累整份 feed**：`feedSchema` 原先把 `itemSchema` 校验放在整份 `safeParse` 里，一条缺 `link`/`title` 的条目会让整份列表变成空数组，与单条丢弃的注释不符。
4. **HTML 文本二次解码风险**：`parse5` 已解码 HTML 实体，`plainText()` 默认再解一次，会把组名里字面量的 `&amp;` 解坏（`A&amp;B` → `A&B`）。
5. **数字实体未拒绝非法码位**：`&#0;` 与 `&#x110000;` 有判断，但 `&#xD800;` 这类代理区码位会生成孤立代理项。
6. **磁力校验允许控制/非 ASCII 字符**：`isValidMagnet()` 的 `[^\\s"'<>]` 放过了控制字符、空格外的不可见字符与非 ASCII，且 `isValidMagnet` 自身不检查长度。
7. **过期注释**：`SourceController` 仍写「只有搜索、只发一次 RSS 请求」；部分文档还写 `rss.ts` 的文本工具/只让番剧页用 parse5。

## 目标与取舍

- **HTML 统一走 `parse5` DOM（`mikan/html.ts`）**：番剧页与条目页共用 `parseHtmlDocument()`、`walkElements()`（显式栈，防深层嵌套递归爆栈）、`attributeOf()`、`classTokensOf()`、`textContentOf()`；注释、脚本与非锚点属性不参与。条目页字幕组文本只认 `p.bangumi-info`，`bangumiId` 优先 `p.bangumi-title` 里的链接，磁力只认 `a[href]`。
- **文本工具集中到 `mikan/text.ts`**：`plainText()`、`decodeXmlEntities()`、`groupPrefixOf()` 不再留在 `rss.ts`；`plainText()` 增加 `decodeEntities` 选项，`parse5` 已解码的 HTML 文本传 `false`（`groupPrefixOf()` 同样不二次解码）；所有特殊字符判断用码位常量：`[`/`]`（`0x5B`/`0x5D`）、`【`/`】`（`0x3010`/`0x3011`）、空白（ECMAScript `\s` 集合）、C0/C1 控制/双向覆写/零宽字符；截断与组名 40 字上限均按 Unicode 码位计，且 40 个码位合法。
- **RSS 逐条容错**：`feedEnvelopeSchema` 只校验到 `rss > channel`，每个 item 单独 `itemSchema.safeParse`；单条失败只丢那一条。形状不是 RSS 才整份返回空。
- **磁力校验收紧**：前缀大小写不敏感，40 位 hex，后面只允许 `&` + 可打印 ASCII（拒绝 `<= 0x20`、`>= 0x7F`、引号、`<`/`>`），长度 ≤ 4096；`parse5` 已解码 HTML 属性，不再手动二次解码。
- **不带单条特判**：43 集缺左括号、35 集缺右括号、`EP27 v2` 都依赖站点按组 RSS 的结构化归属；标题前缀只作无结构化归属时的展示兜底，不解析自由命名的集号/组名。
- 修复过期注释并把 `.ts` 引用、解析方案同步到模块文档与 `server/AGENTS.md`。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server/src/integrations/mikan/text.ts` | 新增：码位过滤/截断、实体解码、码位状态机 `groupPrefixOf()` | 统一文本净化，消除字面量比较与二次解码 |
| `server/src/integrations/mikan/html.ts` | 新增：`parse5` DOM 遍历与取值辅助 | 番剧页/条目页共用成熟 HTML 解析 |
| `server/src/integrations/mikan/groups.ts` | 改用 `html.ts` + `text.ts`；合并重复的组类型 `MikanSubgroup` | 删重复解析/类型代码 |
| `server/src/integrations/mikan/rss.ts` | 逐条 `itemSchema.safeParse`；文本函数迁到 `text.ts` | 单条坏数据不连累整份列表 |
| `server/src/integrations/mikan/resolve.ts` | 条目页改为 DOM 解析；磁力/字幕组/番剧 id 规则收紧；`p.bangumi-info` 限定 | 消除正则扫 HTML 与误匹配风险 |
| `server/src/integrations/mikan/search.ts` | 使用统一的 `MikanSubgroup` 类型；`isUndefined()` 规范 | 清理重复类型与写法 |
| `server/controller/SourceController.ts` | 更新过期注释（实际请求路径与返回值） | 不留与实现不符的说明 |
| `test/server/mikan-{rss,groups,resolve,search}.test.ts` | 补码位/代理对/实体/逐条容错/DOM 忽略注释脚本/磁力字符集/标题区优先用例 | 锁住复查结果 |
| `web/src/api/source.ts` | 注释更正 `subgroupId/subgroupName` 来源为按组 RSS | 与接口实际语义一致 |
| `docs/modules/server/download-source.md`、`server/AGENTS.md`、`docs/modules/web/source-search.md` | 同步实现细节、请求数与失败语义 | 长期约束 |

## 行为变化与兼容性

- 接口 JSON 字段不变；解析更宽容（属性顺序/引号/大小写/实体、单条坏 item）也更严格（磁力控制字符/非 ASCII、DOM 只认锚点）。
- 关键词搜索完整路径为 4 个基础请求 + 至多 16 个按组 RSS（4 = 关键词 RSS、首条条目页、番剧 RSS、番剧页并行），任一步失败继续降级。
- 真实快照验证：全局番剧 RSS 402 条、关键词 100 条，合并后 403 条；362 条带站点 `subgroupId`，43 集归 FSD粉羽社（`614`，集号 43），两条 v2 归生肉/不明字幕（`202`，集号缺省），第五条组均正常；剩余 41 条中 40 条为雪飘工作室（按组 RSS 单次上限 100 外的旧条目，`groupName` 与站点组名一致）、1 条 `Cam`（剧场版前缀，站点组列表外，按前缀兜底），无 `[`/`】` 残留。
- `mikan/` 读取条目页、番剧页都不再把 HTML 返回给前端，也不落盘。

## 验证

- `pnpm exec vitest run test/server/mikan-rss.test.ts test/server/mikan-groups.test.ts test/server/mikan-resolve.test.ts test/server/mikan-search.test.ts test/server/bangumi-align.test.ts test/server/video-container.test.ts test/web/last-source.test.ts`：91 项通过；
- 真实快照临时集成校验：上述计数、43 集/v2 归属、5 个条目页的 `bangumiId`/`publishGroup`/磁力均符合预期；
- `pnpm exec vitest run`：全量 169 个测试文件、1623 项通过；
- `pnpm --filter web type-check`、`pnpm exec tsc --noEmit -p server/tsconfig.json --skipLibCheck`、`pnpm --filter web build`、`pnpm --filter server build` 通过；
- `node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs` 通过。

## 关联文档

- `docs/modules/server/download-source.md`
- `server/AGENTS.md`
- `docs/modules/web/source-search.md`
- 前序记录：`docs/changes/server/2026-12-20-mikan-subgroup-feed.md`
