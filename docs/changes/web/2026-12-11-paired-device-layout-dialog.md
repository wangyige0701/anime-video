# 已配对设备：布局改为「说明 + 全部清除」同行，确认弹窗换成全局封装

## 1. 布局

用户截图里三处不对：标签垂直居中飘在整块中间；说明文字在列表**下面**；「全部清除」也在下面。

- `SettingField` 加两个可选属性（默认值不变，其它设置项零影响）：
  - `align="top"` → 标签顶对齐（`align-items: start`）；
  - `wide` → 控件不再受 380px 上限约束。
- 说明与「全部清除」不再是 `SettingField` 的 `hint`（那套语义是「控件下方的说明」），
  改成插槽里的行内工具条 `.device-toolbar`：`.device-hint { flex: 1; min-width: 0 }`
  占满剩余宽度、可以换行，按钮 `flex-shrink: 0` 钉在右端，`align-items: center` 让说明
  换到多行时按钮仍在垂直中线上。
- 列表与说明同宽（`wide`），两者左右边缘对齐，不再出现「说明比列表宽一截」。

实测（Edge，三种宽度，读 `getBoundingClientRect`）：

| 视口 | 说明 / 按钮是否同行 | 说明宽 | 说明行数 | 列表 top | 溢出 |
| --- | --- | --- | --- | --- | --- |
| 1440 | 是（中线差 < 1px） | 534 | 1 | 393.6（在工具条下方） | 无 |
| 1082 | 是 | 446 | 1 | 411.6 | 无 |
| 820 | 是 | 184 | 3（高 54px） | 480.4 | 无 |

## 2. 确认弹窗

`ElMessageBox` 是 Element 直接挂到 `body` 的弹窗，读默认亮色变量，**不在
`assets/elements/dialog.scss` 的主题覆盖范围里**——深色主题下就是一块白底方块、位置跑偏、
遮罩与圆角都对不上（用户截图二）。项目本来就有 `openDialog()` 这套封装，这里之前没用。

- 新增 `components/common/ConfirmDialog.vue`：一句说明 + 「取消 / 确认」两个页脚按钮，
  按钮在 `setup` 里声明（放到 `onMounted` 会有一帧没有按钮）。
- 新增 `utils/dialog/confirm.ts` 的 `confirmDialog()`：`title` / `message` / `confirmText` /
  `danger`，返回 `true` / `false`、**不抛错**——取消是正常路径，调用方不必 `try/catch`。
- 设置页两处改用它：单台「撤销」（`danger: true`），以及原先**没有**二次确认的「全部清除」
  （文案带台数：`清除已配对的 N 台设备？所有手机与电脑都会立刻断开…`，N 取列表长度、
  列表读不到时退回 `tokenCount`）。
- 顺带把 `DetailSeason.vue` 里「删除空集占位」也换成同一套：那是仓库里最后一处 `ElMessageBox`，
  留着就是下一块白底方块。**该删除路径没有在运行时走通**（需要有可删的空集占位数据），
  只做了类型检查、构建与季详情页加载验证。

实测：弹窗 `420×`、居中（1440 下 x=510）、底色 `rgb(74, 58, 153)`（`d-5`）、遮罩存在、
按钮为 `el-button` / `el-button--danger`，取消后列表条数不变（2 → 2）；两个弹窗文案与预期一致。

## 3. 文档

- `docs/modules/web/dialog.md` 新增第 9 节「简单确认：`confirmDialog()`」，写明「不要用
  `ElMessageBox`」及其原因。
- `web/AGENTS.md` 的全局对话框一节补同一条红线。

## 验证

`vue-tsc`、`check-undefined`(554 文件)、`check-vue-tags`、`pnpm --filter web build` 通过；
浏览器读 DOM + 截图覆盖：布局三种宽度、两个确认弹窗、季详情页加载（无 `pageerror`）。
