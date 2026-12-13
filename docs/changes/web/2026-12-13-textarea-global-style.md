# 多行输入框（textarea）套用全局深色配色

## 现象

Bangumi 同步面板第 1 / 3 步展开「补充说明」后，输入框是 Element Plus 默认的浅紫底（实测 `rgb(86, 68, 179)`、文字 `rgb(215, 208, 255)`），与同面板其它输入框的「近黑半透明底 + 白字」完全不一致。

## 根因：规则挂错了选择器，从来没命中过

`web/src/assets/elements/input.scss` 里早就写了 textarea 的配色，但放在 `body .el-input { … }` 内部：

```scss
body .el-input {
	.el-textarea__inner { … } // 永远命中不了
}
```

Element Plus 的 textarea 分支**根节点 class 是 `el-textarea`，不含 `el-input`**。实测：

```
rootClass: "el-textarea el-input--panel"
insideElInput: false
```

所以那条规则一次都没生效，输入框一直用 Element 的默认底色。这不是「没应用全局样式」，是全局样式写在了错误的选择器层级上——注释里写着「textarea 需要单独给一份」，但那份给错了位置。

## 改法

- 把 textarea 的配色从 `.el-input` 里提出来，挂到同级 `body .el-textarea`：
    - `.el-textarea__inner`：`rgba(0,0,0,.24)` 底、`6px` 圆角、`rgba(255,255,255,.12)` 内描边、实值纯白、占位 34% 白；hover 24% 白描边、focus 主题色描边 + `.34` 底。
    - 禁用态 `.el-textarea.is-disabled .el-textarea__inner`：`.18` 底、8% 描边、45% 白字；同时把 `--el-disabled-*` 三个变量挂在 `.el-textarea` 上（Element 的 textarea 规则读的是这组变量，不是 `--el-input-*`）。
- 顺手加 `resize: none`：Element 默认给 textarea 留了右下角的拖拽手柄，在深色面板上很显眼，而这里本来就靠 `autosize` 控制高度。

## 验证

本地开发（Edge 1440，真实库 `乡下大叔成为剑圣` 合并组），同步面板第 1 步展开补充说明后读计算样式：

| 状态 | 修改前                                                  | 修改后                                                                          |
| ---- | ------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 正常 | `bg rgb(86,68,179)` / `color rgb(215,208,255)` / 无描边 | `bg rgba(0,0,0,.24)` / `color #fff` / `0 0 0 1px rgba(255,255,255,.12) inset`   |
| 禁用 | 同上（禁用变量也不在 `.el-textarea` 上，同样不生效）    | `bg rgba(0,0,0,.18)` / `color 45% 白` / `0 0 0 1px rgba(255,255,255,.08) inset` |

- 全仓只有一处 `type="textarea"`（`bangumi-sync/SyncHint.vue`），影响面即此处；`web build-only` 通过，0 console error。
- 禁用态用「给根加 `is-disabled` 等一帧再读」的方式验证（第一帧读到的仍是旧值，属测量时序，不是样式问题）。

## 约定

`web/AGENTS.md` 已补一条：**textarea 的根 class 是 `.el-textarea`，配色必须挂在 `body .el-textarea` 下**，不要再写进 `.el-input` 里。
