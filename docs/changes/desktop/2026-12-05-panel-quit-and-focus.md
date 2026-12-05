# 桌面面板：退出确认与失焦即关

## 1. 服务在跑时退出要二次确认

**现象**：面板上的「退出」点一下就结束进程，`on_app_quit` 顺手把服务全停。误触一次，服务、配对状态都要重来。

**改法**（`desktop/src/dialog.rs` + `desktop/src/panel.rs`）：

```rust
.on_click(cx.listener(|panel, _, window, cx| {
    if dialog::confirm_quit(window, panel.running_services().len()) {
        cx.quit();
    }
}))
```

- 只统计正在运行的服务，`0` 个时直接放行，不打扰；
- 用系统 `MessageBoxW` 挂到面板窗口上，而不是自绘：托盘面板本身是 topmost 小窗，自绘遮罩要额外处理焦点、键盘与多屏居中，收益抵不过成本；
- 按钮是「是 / 否」，默认焦点在「否」（`MB_DEFBUTTON2`）——这个对话框就是为了拦误触，回车不该直接退出。

## 2. 点击面板外部，面板不收起

**现象**：面板出现后直接点面板外部，面板失焦却一直挂着；必须把鼠标移回面板再移出，才会收起。

**根因**：失焦关闭依赖 `cx.observe_window_activation()` 的回调。GPUI 记录的激活状态在被别的窗口（或桌面）抢走焦点时未必更新，回调也就不会触发；而「鼠标进入再移出」走的是另一条 hover 检查，所以只有那种操作才收得起面板。

**改法**：

- `desktop/src/position.rs` 新增 `is_foreground()`：Windows 下直接比较 `GetForegroundWindow()` 与面板 HWND，非 Windows 退回 `window.is_window_active()`；
- `desktop/src/panel.rs` 新增 `watch_foreground_loss()`：面板打开后（留 700ms 抢前台的宽限期）每 250ms 问一次前台窗口，不是面板、也不是目录弹窗就关闭。鼠标还停在面板上、或路径输入框开着时豁免；
- 删除失效的 `observe_window_activation` 失焦路径与 `DirectoryCommand::PanelDeactivated`：保留两套关闭机制只会让同一个「关闭」被触发两次，事件路径既然不可靠就不该留着误导后来人。`was_activated` / `closing` / 目录面板的 activation 订阅随之移除。

## 验证

- `cargo check` 通过（`WINRES_TOOLKIT_PATH` 指向 Windows Kits 的 x64），只剩增量编译锁文件的访问警告，与本改动无关；
- **未做真机交互验证**：托盘面板要真实桌面、真实托盘点击与焦点切换，当前会话无法驱动。复现路径：启动服务 → 打开面板 → 点桌面空白处，面板应在 250ms 内收起；再点「退出」，应弹出「N 个服务仍在运行」确认框，选「否」回到面板、服务保持运行。
