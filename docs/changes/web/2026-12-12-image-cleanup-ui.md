# 设置页「图片清理」卡片 + 面板间距统一 + 列表限高

## 入口

「设置 → 图片 → 图片清理」，只在 `useEditable()`（电脑形态 **且** 管理权限）时挂载。
服务端三个接口另有 `@AdminOnly()`，界面只是第一层。

## 交互

- **扫描**：先只读扫描，给出「共 N 张 / M 张被引用 / 零引用 K 张（可删除 X 张，体积）」，
  上方摘要同时显示图片总数、零引用数、可释放体积。
- **清单**：逐行显示系列名、文件名、体积、修改时间；十分钟内新建的标「刚创建，保留」。
- **删除**：走 `confirmDialog()`（写清文件数、体积、不可恢复、被引用的不会删），确认后显示进度条
  （`done / total`），结束给出「删了几个 / 跳过几个」，跳过项逐条列出原因。
- 删除结束把已删项从清单里摘掉，剩下的（被跳过）留在眼前。

## 布局

- **面板间距**：原来只有下载源页自己包了一层 `flex + gap`。这次「图片」页也有了第二张面板，
  两块卡片的边框直接贴在一起。改为由 `views/setting.vue` 的 `.setting-content` 统一给
  `display: flex; flex-direction: column; gap: 16px`——多面板页的根是「片段」，两块 `.panel`
  直接就是它的子节点；同时删掉下载源页的包装层与那段样式（重复实现）。
- **列表限高**：`el-scrollbar max-height="260px"`，内部滚动。用 `el-scrollbar` 而不是原生滚动条：
  Windows 上原生那条带箭头灰轨，与深色界面不搭；全局主题（`assets/elements/scrollbar.scss`）
  已经把它改成同色系细条（实测 6px 宽、`rgb(215,208,255)`）。
- 时间列原本 92px 会折成两行，收到 108px + `white-space: nowrap`。
- 体积显示新增 `formatFileSize()`（KB / MB）：原来的 `formatBytes()` 只出 GB，一张 35KB 的图会显示成
  「0.0 GB」。

## 验证

- Edge 1440 / 2x：扫描后 6 行、间距 16px、无横向溢出、无 `pageerror`；
- 人为复制行到 42 行：列表高度 262px（含边框）、`wrap.clientHeight = 260`、内容 1385px、可滚动，
  自定义滚动条宽 6px；原生滚动条 `scrollbar-width: none`；
- 五主题截图：面板分界清楚，按钮与列表在浅色（樱花粉）与深色（星夜紫）下都可读；
- `vue-tsc`、`check-vue-tags`、`check-undefined`、`web build` 通过。
