# 播放器目录按职责分层

- 日期：2026-11-30
- 模块：web
- 类型：重构
- 涉及模块：web

## 背景

`src/video/` 与 `src/player/` 都是平铺目录：前者 10 个组件、4 个 hooks、1 个纯函数和 1 个 SCSS 混在一起；后者 9 个文件里状态切片、命令层和平台适配同级。新增文件只能靠文件名猜职责，删除或迁移时要逐个 grep 相对路径。

## 目标与取舍

- `src/video/` 按“渲染 / 复用逻辑”拆成 `components/` 与 `hooks/`，纯函数 `timeline.ts` 与共用样式 `common.scss` 留在根层。
- `src/player/` 按“状态 / 行为 / 平台”拆成 `state/` 与根层的 `commands.ts`、`platform.ts`、`playlist.ts`：状态切片只被 store 组装，命令层是组件唯一入口。
- 没有拆 pnpm 工作区、没有引入 barrel `index.ts`：当前只有一个消费者，barrel 会掩盖依赖方向并制造循环导入风险。
- 跨目录引用统一用 `@/` 别名，同一目录内保留 `./`；`storage/engines/*` 的 `../engine` 也改为别名，避免目录再调整时批量改相对层级。

## 涉及文件

| 文件                                                       | 改动                                                |
| ---------------------------------------------------------- | --------------------------------------------------- |
| `web/src/video/components/*.vue`                           | 10 个播放器组件从 `video/` 移入                     |
| `web/src/video/hooks/*.ts`                                 | 预览图、音量手势、快捷键 4 个 hook 从 `video/` 移入 |
| `web/src/player/state/*.ts`                                | 6 个状态切片从 `player/` 移入                       |
| `web/src/stores/player.ts`                                 | 导入改为 `@/player/state/*`                         |
| `web/src/components/detail/VideoBox.vue`                   | 改为 `@/video/components/VideoCore.vue`             |
| `web/src/storage/engines/{indexed-db,local-storage}.ts`    | `../engine` 等改为 `@/storage/*`                    |
| `test/web/player-capabilities.test.ts`                     | 导入路径同步                                        |
| `web/AGENTS.md`、`docs/modules/web/player-architecture.md` | 目录职责与约束同步                                  |

## 行为变化与兼容性

- 纯目录调整，不改任何运行时行为、导出名称或组件 props。
- 组件自动导入配置只扫描 `src/components`，播放器组件一直显式导入，移动后无需改 Vite 配置。
- 约定：`player/` 内相对导入只允许同目录，跨目录一律 `@/`；播放器组件不 import `Series`/`Season`/`Episode`。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm exec vitest run`：61 个测试文件、575 条用例全部通过。
- `pnpm --filter web build` 通过（SCSS 的 `@use '@/video/common.scss'` 可正常解析）。

## 关联文档

- `docs/modules/web/player-architecture.md`
- `web/AGENTS.md`「项目概览」「播放器现有架构」
