# 下载设置页：两张面板之间补上间隙

## 问题

`views/setting/download.vue` 直接并列渲染 `DownloadSettingsCard` 与 `DownloadEngineCard`，
而卡片根节点（`SettingSection` 的 `.panel`）**自己没有外边距**——其余设置分组只有一张卡片，
从没需要过。结果两张卡片的边框贴在一起，看起来像一张被切成两半的卡片。

实测（Edge，1440×900，`/setting/download`，修复后）：第一张 `bottom = 493`、第二张
`top = 509`，间隙 16px；修复前两张直接相接（截图里两条边框贴死、两个 `12px` 圆角相接处
露出一道缝）。

## 做了什么

`download.vue` 加一层容器，纵向 flex + `gap: 16px`：

```vue
<div class="download-settings">
	<DownloadSettingsCard … />
	<DownloadEngineCard … />
</div>
```

间距只在页面里给，不动 `SettingSection`：给 `.panel` 加外边距会让「只有一张卡片」的分组
底部多出一段空白，那是另一处视觉问题。

## 验证

浏览实测同一页：`firstBottom = 493`、`secondTop = 509`、`gap = 16`，截图两张卡片边框
之间有均匀间隙、圆角各归各的。`vue-tsc`、`check-undefined`、`check-vue-tags` 通过。
