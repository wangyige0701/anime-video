# P7c：新建系列 / 新建季抽屉

## 背景

P7b 已交付 `POST /data/library/series` 与 `/season`，但前端还没有任何入口。设计 `03` 要求：首页「新建系列」、系列详情页「新建季」，三步（选目录 → 选条目 → 确认），容器是**抽屉**而不是弹窗。

## 改动

### 1. 抽屉设施（新增）

- `utils/drawer/`：`openDrawer()` + `DrawerHost.vue`。与 `openDialog()` 同一套 Promise 语义（`confirm` → resolve，关闭 → `DialogCanceled`）、同一套独立应用挂载与 Devtools 清理；差别只有容器与页脚归属——el-drawer 没有 footer 插槽，按钮由内容组件渲染，所以 `openDrawer()` 不接收 `buttons`。
- `assets/elements/drawer.scss`：抽屉的主题变量映射（与 `dialog.scss` 同一套 `--el-*` 覆盖）、`max-width: 82vw`、窄屏铺满、抽屉体改为「步骤条 + 滚动区 + 固定页脚」的列布局。
- `router.afterEach` 同时收掉抽屉（`closeAllDrawers()`）。

### 2. 新建流程（新增）

- `GET /data/library/roots`：允许根目录的 `{ index, path }` 选项。只读、`/data` 下继承 `localOnly`；`rootIndex` 的语义因此对前端可用（此前白名单只由 CLI 维护，前端拿不到）。
- `CreateEntryAction.vue`：入口按钮（首页顶栏、详情页标题行），判定 `useEditable()`、打开抽屉、处理结果（新建系列→刷新列表并跳详情；新建季→通知详情页重取）。
- `CreateEntryDrawer.vue`：三步表单。选目录（根 + 两个目录名 + 路径预览）、选条目（当季检索 3 页 / 关键词搜索，卡片含封面、中文名、原名、日期/话数/平台）、确认（可改目录名/季标题/系列标题、封面档位多选、新建季的「独立展示 / 并入现有季」）。
- `utils/entryName.ts`：自动填充前的净化（NFKC、非法字符、开头点、结尾点空格、控制字符、Windows 保留名、80 字符上限）与路径中间省略。只填不覆盖用户已手改的值；洗不出名字时提示手填，最终仍由服务端 `normalizeEntryName()` 裁定。

### 3. 服务端行为修正

`resolveProfile()` 原本「用户给了标题就整体返回入参」，导致改标题时简介与首播日期一起丢掉（确认页上它们明明来自条目）。改为逐字段 `??` 合并：改哪个字段只改哪个。

### 4. 样式组织

- `CreateEntryDrawer.vue` 的样式抽到 `create-entry.scss`（`<style scoped src>`）；主题色收敛成 `$text-*` / `$bg-*` 变量，候选卡片与封面档位共用 `pickable` / `corner-check` mixin。
- 步骤条抽成组件 `components/common/StepBar.vue`，`SyncDialog` 与抽屉共用（此前是两份内联标记 + 一份 mixin）。
- 新增 `scss/mixin/clamp.scss`：源码只写标准 `line-clamp`，另给 `max-height: n × line-height` 兜底。实测本仓构建链（Vite 8 + Lightning CSS 1.33）**不会**为 `line-clamp` 生成 `-webkit-` 三件套，旧 WebView 上标准属性不生效，只写标准属性会让卡片被长文案撑开；`max-height` 让这些环境退化成无省略号的硬截断。`user-select` / `backdrop-filter` 这类产物会自动补前缀的，源码里没有手写。

## 未包含（有意）

- **「已有图片」**：新建季时从该系列 `.img` 复用图片。创建接口目前只有 `imageSizes`（下载），没有 `imageRefs`；补它要动服务端入参、图集写入与用例，不塞进本批。
- **封面档位拖动排序**：现在按勾选顺序记序（勾错了取消再勾）。
- **年份筛选 / 加载更多**：当前只有当季（3 页 30 条）与关键词（1 页）。

## 验证

- `pnpm --filter web type-check`、`pnpm --filter web build`、`node scripts/check-vue-tags.mjs` 通过。
- `pnpm exec vitest run test/web/entry-name.test.ts`：9 例通过（非法字符、零宽字符、保留名、码点截断、路径预览）。
- `pnpm exec vitest run server/test/library-create.test.ts`：12 例通过（新增根目录选项 2 例）。
- 手工（Edge + playwright-core，dev 3021/3020）：抽屉宽 720px；三步可前进/后退；当季检索返回 30 条；确认页目录名自动填充、简介截断、封面档位可选；未点击「创建」——**没有在真实库上建目录**。
