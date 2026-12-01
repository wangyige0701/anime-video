# 移动端详情页与对话框自适应

- 日期：2026-12-01
- 模块：web
- 类型：修复

## 背景

壳层改完之后（见 `2026-12-01-mobile-shell.md`），详情页仍然不可用：

- `.detail` 的 `padding-right: calc($menu-width + $main-padding + 50px)` 是给浮动侧边栏让位的，导航移到底部后这笔 180px 没有意义。375px 屏扣掉两侧 180px，内容区只剩 **15px**。
- `.top` 是 `flex-wrap: nowrap`，海报固定 220px，在 375px 屏里横向溢出。
- 对话框宽度由调用方写死（Bangumi 同步 860px、图片排序 720px），Element Plus 不会自适应，窄屏横向溢出、页脚按钮出界。

## 目标与取舍

**详情页保留「海报 + 信息」并排**，只把海报从 220px 收到 104px，而不是改成竖排大图：竖排后首屏只剩一张封面，集数面板要滚很久才看得到；并排在小屏上信息密度更高，也和桌面版是同一套阅读顺序。

**对话框宽度在全局收口**，不逐处改调用点：`openDialog()` 的 `width` 表达的是「我理想中多宽」，能不能放下属于对话框自身的能力，放在 `assets/elements/dialog.scss` 里用 `max-width` 夹住最省事，也避免以后新增对话框再踩一次。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/views/[seriesId]/[name].vue` | 窄屏覆盖 `--padding` 与 `padding-right`，缩小标题与信息字号；`.collapse-all` 移到标签栏上方 | 右侧侧边栏偏移在窄屏等于拿走半屏 |
| `web/src/components/detail/DetailImage.vue` | 窄屏海报 220px → 104px | 与信息并排时不至于挤死信息区 |
| `web/src/components/detail/DetailSeason.vue` | 窄屏集数网格 `padding` 收到 12px、`gap` 8px | 20px 左右内边距在 375px 屏上太奢侈 |
| `web/src/assets/elements/dialog.scss` | 窄屏 `max-width: calc(100vw - 2 * $mobile-padding)`，正文左右 padding 收窄 | 固定 860/720px 的对话框在窄屏溢出 |
| `web/AGENTS.md` | 「移动端适配」补两条 | 记录对话框与页面留白的处理位置 |

## 实现要点

- `.detail` 的窄屏处理只覆盖 `--padding` 与 `padding-right`，`padding-left: var(--padding)` 继续复用变量，不重复写值。
- `DetailImage` 只改 `.image-container` 宽度：内部 `.image` 用 `calc(100% * var(--count))` 与 `offset` 位移做轮播，宽度收窄后位移逻辑不用动。
- `.collapse-all`（全部关闭）桌面固定在 header 下方右侧留白区，窄屏没有留白区可站，移到标签栏上方 `bottom: $tabbar-height + 安全区 + 12px`，与回到顶部按钮（`+83px`）错开，两者同时出现也不重叠。
- 对话框用 `max-width` 而不是覆盖 `width`：Element Plus 通过 `--el-dialog-width` 下发宽度，`max-width` 与它正交，不需要 `!important`，也不会和 `width: 50%` 的默认值打架。
- 对话框正文左右 padding 单独收窄，因为窄屏下 `20px × 2` 会明显压缩表单与表格可用宽度。

## 行为变化与兼容性

- 桌面（> 768px）细节不变。
- 768px 及以下：详情页内容全宽、海报 104px 与信息并排、标题 1.15rem；对话框宽度被夹到 `100vw - 24px`。
- 对话框里原本依赖宽度的内容（Bangumi 同步的步骤条、图片排序的四列网格）会被压缩，图片排序网格用 `repeat(auto-fill, minmax(110px, 1fr))` 会自动降列；步骤条未针对性调整，属于已知不足。

## 验证

- `pnpm --filter web build-only` 通过（SCSS 媒体查询与对话框样式编译正常）。
- `pnpm --filter web type-check` 通过。
- 仓库根 `pnpm exec vitest run` 全部通过（本批无新增用例）。
- **未做视觉验证**：375×812 下的详情页排版、对话框内步骤条与网格的实际折行需要在 DevTools 设备模式或真机确认。

## 关联文档

- `web/AGENTS.md`「移动端适配」「全局对话框」
- `docs/changes/web/2026-12-01-mobile-shell.md`
