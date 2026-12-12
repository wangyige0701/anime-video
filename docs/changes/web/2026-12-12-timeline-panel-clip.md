# 修复桌面时间轴展开面板被内容带裁掉

- 日期：2026-12-12
- 模块：web
- 类型：修复

## 现象

PC 首页把筛选切到「时间」并悬停刻度条后，向上浮出的完整面板只剩顶部一条：年份与月份数字贴着条顶，柱体和面板下半截都看不到（用户截图里红框标出的那块）。面板本身按设计是 112px、绝对定位向上溢出 `.axis-wrap`（26px）。

## 根因

`a56c5b7`（「抽屉与筛选内容带换 el-scrollbar」）把内容带从普通 `div` 换成了 `el-scrollbar`：

- 原来 `.content` 是普通块，桌面没有任何 `overflow`，面板向上溢出可以正常浮在过滤栏上；
- `el-scrollbar` 的根与 `__wrap` 恒为 `overflow: hidden` / `auto`，面板被裁成内容带自身的高度（26px）。

当时注释里「桌面 `var(--filter-content-max)` 失效退回 `none`，正好不限制」的推论只对 **max-height** 成立，对 `overflow` 不成立——这是漏掉的一环。

## 改法

`IndexFilterBar.vue`：

- 内容带加 `:class="{ 'is-date': filter.mode === 'date' }"`；`.content.is-date` 在桌面把根与 `__wrap` 都设为 `overflow: visible`。
- **只给时间模式**：标签 / 状态模式仍靠这一层横向滚动，放开 overflow 会让溢出的选项冲出栏外（宽度不足时能滚，现在不会）。
- 窄屏块里把 `.content, .content.is-date` 还原成 `overflow: hidden` + wrap `auto`——时间轴在紧凑版面是文档流里的常驻块，本来就该由栏内滚动接管，不能放开。
- 窄屏时间模式的 `--filter-content-max` 改为 `max(24vh, 136px)`：面板固定 132px，矮屏（横屏 500px 高时 24vh 只有 120px）会把最下面一行月份数字切掉 12px，需要滚动才看得全。

`IndexTimeAxis.vue`：

- 展开面板补 `z-index: 2`。放开裁剪后暴露出第二个问题：`el-segmented__item-label` 是 flex 子项且自带 `z-index: 1`（flex 子项的 z-index 不要求定位即生效），面板 `z-index: auto` 时「按系列 / 按季 / 标签 / 状态 / 时间 / 排序」这些文字会直接透在深色面板上，像叠了两层。

## 涉及文件

| 文件                                          | 改动                                                                                      |
| --------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `web/src/components/index/IndexFilterBar.vue` | `is-date` 类 + 桌面放开 / 窄屏还原 overflow，窄屏时间模式内容上限 136px                   |
| `web/src/components/index/IndexTimeAxis.vue`  | 展开面板 `z-index: 2`（压在分段控件文字之上）                                             |
| `web/AGENTS.md`                               | 时间轴条目补「overflow 必须放开 + z-index」；`el-scrollbar` 通用约定补「不限高 ≠ 不裁剪」 |
| `docs/modules/web/index-filter.md`            | 记录两条约束与矮屏下限的原因                                                              |

## 验证

- Edge（playwright-core，`127.0.0.1:3021`，真实首页）：
    - 1440 / 1180 / 1024 三个宽度、时间模式悬停后，`.time-axis` 完整 112px，根与 wrap `overflow: visible`；
    - 面板底部（bottom-8）、中部、顶部三个点命中的都是面板自己的元素（`label` / `month` / `panel-head`），没有被列表或控件覆盖；
    - 1440 下「筛选」分段控件位置的最上层元素是面板的 `month`，不再透出「时间 / 按系列」文字；
    - 指针移出后面板正常收起（`time-axis` 回到未展开类名）。
- 标签模式：`.content` 仍是 `hidden` / `auto`，宽度不足时横向滚动保留（1024 / 1180 / 1440 实测内容未溢出、不需要滚）。
- 手机端（`isMobile + hasTouch`，DPR 2）390×844、360×640、375×500、320×480：
    - 紧凑版面时间轴是常驻块，展开后 132px 全部可见，底部命中自身；
    - 390 / 360 上内容带就是 132px；375×500 与 320×480 靠 136px 下限不再切掉月份数字（改前 500px 高只有 120px）；
    - 三个尺寸都 0 `pageerror`。
- `pnpm --filter web type-check`、`check-vue-tags`、`check-undefined` 通过。
- 未覆盖：真实触屏手指捏合/划选的手感（自动化只验尺寸与命中，手势逻辑本次未改）；矮屏 136px 下限带来的栏高变化只量了数值，没有真机观感确认。
