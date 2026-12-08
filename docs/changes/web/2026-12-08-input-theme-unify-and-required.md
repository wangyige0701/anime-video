# 输入框全局统一 + 目录名必填校验

- 日期：2026-12-08
- 范围：web（全局样式 + 新建抽屉）
- 提交主题：`assets/elements/input.scss`、`select.scss`、`Search.vue`、`scss/token.scss`、`components/library/CreateEntryDrawer.vue`、`utils/formRules.ts`

## 背景

用户指出新建抽屉确认页的两个目录名输入框「看着像下拉框」，并追问是不是全局样式；要求：

1. 输入框样式要优化，没进全局就补进全局，**整个页面的输入框统一**；
2. 系列目录名与季目录名**必填**，一定要做校验；
3. 季目录名**不要给默认值**。

## 改了什么

### 1. 输入框：一套「深色框」走全局

`elements/input.scss` 里 `.el-input` 的默认值从 `--el-input-bg-color: l-2`（基色混 10% 白）改成：

| 项   | 值                                                           |
| ---- | ------------------------------------------------------------ |
| 底色 | `rgba(0, 0, 0, 0.24)`，聚焦 `0.34`                           |
| 描边 | `rgba(255, 255, 255, 0.12)` 内阴影，hover `0.24`，聚焦 `l-7` |
| 圆角 | `--el-input-border-radius: 6px`                              |
| 文字 | 实值纯白，占位 34% 白，图标同占位                            |

`l-2` 在五套主题里都是一块亮紫/亮橙砖，既不像输入框、又和下拉框撞脸，实值压在浅底上还发灰——这正是用户看到的「和下拉框一样」。

三个易踩的点都写进注释了：

- **圆角必须写在 `--el-input-border-radius` 变量上**，不能直接给 `.el-input__wrapper` 写 `border-radius`：顶栏搜索框把这个变量设成 `var(--el-component-size)` 做胶囊，写死 6px 会把胶囊抹平（第一版就是这么错的，实测半径从 32px 掉到 6px）。
- `el-select` 同步成同一套（`--el-fill-color-blank` = 同一个近黑、描边与圆角一致）：输入框与下拉框是同一类控件，只是多一个箭头。
- `.el-input--panel` **只留 `--el-input-height: 36px`**，不再另写一套配色——两套配色并存就是同类控件在不同页面长得不一样的根源。

顺带清掉 `scss/token.scss` 里随之失效的 `$input-bg-color` / `$text-color-placeholder` / `$border-color` / `$border-hover-color` / `$border-focus-color`（全部 0 引用），免得后来人再拿 `$input-bg-color` 拼一块亮砖。

### 2. 顶栏搜索框去掉第二套配色

`components/common/Search.vue` 原来自己覆盖 `--el-input-bg-color: d-3`，于是同一页里搜索框比别的输入框亮一大截、占位字糊在亮底上。现在它只保留形状差异（`--el-input-border-radius: var(--el-component-size)`，胶囊），配色沿用全局。

### 3. 目录名必填 + 校验

- 新增 `utils/formRules.ts` 的 `requiredName(label)`：`trim()` 后判空。不能只写 `{ required: true }`——Element 认为 `'   '` 是非空字符串，纯空格能一路提交到服务端再被回一句「不能为空」，用户看到的是「明明填了却报错」。`required: true` 保留，只为标签上的星号。
- 步骤 1 表单：只有季目录名必填（系列目录名等步骤 2 由条目自动填入，在这里就要求填名会把「先选番、再自动取名」的顺序堵死）。
- 确认页表单：两个目录名都必填。
- **留空时「下一步 / 创建」不再置灰**：点下去先过 `el-form` 校验，错误就地贴在字段下方。禁用的按钮点不动也不说原因，用户只能自己猜。
- 「创建」的禁用条件只剩「条目详情未到」与「并入模式未选目标季」这类硬前提；后者点下去会提示「请选择要并入的目标季」。
- `.panel :deep(.el-form-item)` 的间距从 Element 默认 18px 加到 26px：错误行是绝对定位（避免报错时整块跳动），18px 里塞不下「占位提示 + 输入框 + 错误行」，错误文字会贴住下一个标签。

### 4. 季目录名不再预填

- `seasonName` 初值从 `defaultSeasonName(seasonCount)` 改为空串，选中条目时也不再 `||= '第 1 季'`。
- 原来那个函数改名为 `suggestSeasonName()`，只用于占位提示（`例如：第 4 季`，N 由现有季数推出来）：写法建议还在，默认值没了。
- 理由写进代码注释：目录名是 id 的一部分、创建后不可改，预填会让人一路点到底、落下一个自己没看过的名字。

## 验证

- 样式实测（Playwright 取计算值）：抽屉输入框 / 设置页面板输入框 / 下拉框均为 `rgba(0,0,0,0.24)` 底 + `12% 白` 描边；抽屉输入框与下拉框圆角 6px；顶栏搜索框仍是胶囊（32px），填充色与全局一致。
- 表单行为实测：季目录名留空点「下一步」→ 停在步骤 1，字段下方出现「请填写季目录名」；确认页清空两个目录名点「创建」→ 两条错误同时出现，**创建请求 0 次**；填回合法名字 → 请求 1 次。
- 落日橙主题截图复核：深色框、红色错误提示、与下方路径预览不重叠。
- `pnpm exec vitest run`：133 文件 / 1261 例通过（新增 `test/web/form-rules.test.ts` 3 例；`entry-name.test.ts` 跟随改名）。
- `pnpm --filter web type-check`、`pnpm --filter web build`、`node scripts/check-vue-tags.mjs` 通过。

## 已知限制

- 错误提示紧贴输入框下沿（Element 的 4px），字段间距保证了它不会撞到下一个标签，但没有额外留白。
- 仍只有深色主题；新增亮色主题时 `input.scss` 的这套 rgba 要整体过一遍。
- `el-select` 的 `is-focused` 依然是主色 1.5px 描边，没改成 `l-*` 梯度（与之前一致）。
