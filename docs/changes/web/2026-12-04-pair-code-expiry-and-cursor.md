# 配对码过期清空、播放器控制栏隐藏时一并隐藏光标

## 1. 配对码过期后回到默认态

**现象**：配对码过期后，6 位数字仍留在设置页上，只在旁边多一句「已过期，请重新生成」。用户很容易照着这串已作废的数字去手机里输，配对必然失败。

**改法**（`web/src/components/setting/ClientSettingsCard.vue`）：

- 新增 `activeCode`：只有 `expiresAt > now` 时才算有码。展示、倒计时、按钮文案全部读它，不再读原始 `code`。
- 倒计时每秒 tick 到期时清空 `code` / `expiresAt`，界面立即回到默认态：`------` + 「未生成」，按钮从「重新生成」变回「生成配对码」。
- **不自动续码**：过期后要生成必须由用户点按钮，与「打开面板不会自动检索 Bangumi」是同一条原则——产生新凭据的动作应该显式。
- `loadCode()` 拿到已过期的返回值也按未生成处理，避免首帧闪一下旧数字。

## 2. 控制栏隐藏时鼠标指针一起隐藏

**现象**：全屏播放时鼠标停在画面上，控制栏按时淡出，但指针一直留在画面上。

**根因**：`.video-mask` 本身有 `cursor: none`，可顶部 `.video-title` 与底部 `.video-controller` 虽然已经 `opacity: 0`，仍然占位并可命中，它们自己的 `cursor: default`（按钮、滑块是 `pointer`）盖过了遮罩。指针停在刚才操作过的区域时，指针自然一直可见。

**改法**：

```scss
.video-mask:not(.is-controller-active) :deep(*) {
	cursor: none !important;
}
```

- 只在控制栏收起时命中；`is-controller-active` 一加回来（鼠标移动、点击）规则失效，指针恢复。
- 只改光标，不动 `pointer-events` 与命中测试：收起状态下的隐藏按钮仍按原逻辑响应，避免引入「点一下隐藏面板里的按钮触发意外操作」这类新问题。

## 验证

- 设置页（服务端 `PAIRING_CODE_TTL_SECONDS=8` 缩短有效期）：生成后 `085726 / 剩余 00:08 / 重新生成`；等待 9.5s 后变 `------ / 未生成 / 生成配对码`（颜色降到 `l-6`）；点按钮后立刻出现新码与新的倒计时。
- 播放器（Edge + playwright-core，1440×900）：鼠标移到顶部标题区 → 控制栏在场时 `cursor: default`；停 2.8s 控制栏收起 → 该点与画面正中都是 `cursor: none`；再移动鼠标 → 恢复 `default`。
- 全屏（`requestFullscreen()` 后重复同样步骤）：在场 `default`，收起后 `none`。
- `vue-tsc`、全量 `vitest` 通过。
