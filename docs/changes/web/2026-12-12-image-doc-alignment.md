# 图片压缩：文档与注释回填「固定基准宽 × 倍数」，测试夹具移除非法的 560

- 日期：2026-12-12
- 模块：web
- 类型：文档
- 涉及模块：web / server

## 背景

目标宽度从「容器实测宽 × 倍数 + 宽度阶梯」改成「海报基准宽 220 × 倍数」的那次提交
（`6aba39f`）声明「文档里的 `widthSteps`、560/720 等旧数字同步改写」，实际只改了
`docs/modules/web/image-render.md` 的一部分，下面几处仍在描述已经不存在的规则：

- `utils/imageCompress.ts` 头注释：「目标宽度 = 容器宽度 × 清晰度倍数」「1366 → 560」，
  `cacheKey` / `peekDisplayImage` 还在讲「同一张图只升不降」「后台升级」；
- `utils/imageSettings.ts`、`stores/imageSettings.ts`：「目标宽度 = 容器/显示宽度 × 倍数」；
- `AppImage.vue`：「缩到显示尺寸 × DPR」；
- `web/AGENTS.md`：整段写的是容器宽度、`IMAGE_BUDGET.widthSteps`、`peekCompressedImage()`、
  缓存键 `src|目标宽度|阈值`——三处标识符/规则都已删除或改名；
- `docs/modules/web/image-render.md` 的调用签名还带 `displayWidth`，验证段的 blob 尺寸是
  2.5x 之前的 `440x627`；
- `server/AGENTS.md` 的访问控制表只把 `GET /data/settings` 列为受限读，实际已有 5 类；
  `docs/modules/server/image-library.md` 仍写「本项目不提供删除入口」；
- `test/web/image-compress.test.ts` 的夹具还用 `targetWidth: 560`——这是阶梯时代的档位，
  现在任何设置都算不出 560，用例虽然能过，但描述的是一张不存在的配置。

## 目标与取舍

只改文档/注释与测试夹具，不动压缩行为。原则是「以当前代码为准」：

- 唯一规则写成「目标宽度 = 海报基准宽 220 × 倍数，夹在 240–2048」，并说明**为什么**不按
  容器宽、为什么不再加阶梯（会给同一张封面留两份 blob / 只是把 550 抬到 560）。
- 缓存键统一写成 `src|阈值|倍数`；`peekDisplayImage()` 不再描述不存在的「后台升级」。
- 「敏感 GET」在 `server/AGENTS.md` 用一张清单列全，并注明都走 `@AdminOnly()`。
- 图片库文档把「没有删除入口」改成「运行时不自动回收，唯一入口是设置页显式清理」，与
  `image-prune.md` 对齐。

## 涉及文件

| 文件 | 改动 |
| --- | --- |
| `web/src/utils/imageCompress.ts` | 头注释、`cacheKey`、`peekDisplayImage()` 说明改为固定基准 |
| `web/src/utils/imageSettings.ts`、`web/src/stores/imageSettings.ts` | 倍数含义改为「海报基准宽 × 倍数」 |
| `web/src/components/common/AppImage.vue` | 去掉「显示尺寸 × DPR」 |
| `web/src/utils/shimmer.ts` | 变量来源 `main.scss` → `root.scss`；兜底 1.6s → 1.8s（与 CSS 一致） |
| `test/web/image-compress.test.ts` | 夹具 `targetWidth` 560 → 550，期望值同步 |
| `web/AGENTS.md` | 图片渲染整段回填当前规则 |
| `docs/modules/web/image-render.md` | 调用签名去掉 `displayWidth`；验证段 blob 尺寸改为 550×784 |
| `docs/modules/server/image-library.md` | 删除入口的表述改为指向「图片清理」 |
| `server/AGENTS.md` | `decorators/` 补 `AdminOnly`；访问控制表列改「敏感 GET」并列全清单 |
| `server/controller/SeriesController.ts` | 合并 `getSeriesImages` 上重复的两段 JSDoc |

## 实现要点

- 注释里保留历史原因（为什么固定基准、为什么不加阶梯），避免下次有人「优化」回去。
- `web/AGENTS.md` 只写当前有效结论，历史过程留在本记录与 `image-target-width.md`。
- 测试夹具改成 550 而不是把期望值写死成「任意数」：550 是默认 2.5x 下唯一的真实目标，
  用例失败时更容易判断是规则变了还是数字抄错了。

## 行为变化与兼容性

无行为变化。`shimmer.ts` 的兜底值只在 CSS 变量读不到时生效（测试环境 / 样式未注入），
从 1.6s 对齐到 CSS 的 1.8s，避免开发态相位与生产不同步。

## 验证

- `pnpm exec vitest run test/web/image-compress.test.ts test/web/image-settings.test.ts`：20 例通过。
- `pnpm --filter web type-check`、`pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck`、
  `check-undefined`（573 文件）、`check-vue-tags` 通过。
- 未重新跑浏览器实测：只改注释、文档与测试夹具，渲染路径未变。

## 关联文档

- `web/AGENTS.md`「图片渲染」
- `docs/modules/web/image-render.md`
- `docs/modules/server/image-library.md`、`docs/modules/server/image-prune.md`
- 历史记录：`docs/changes/web/2026-12-12-image-target-width.md`（其「文档同步改写」的结论由本次补齐）
