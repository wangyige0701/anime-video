//! 退出确认。
//!
//! 面板上的「退出」会先停掉全部服务再结束进程，属于不可撤销的操作：
//! 误触一次就要重新起服务、重新配对。这里用系统 MessageBox 而不是自绘对话框——
//! 托盘面板本身是 topmost 小窗，自绘遮罩要额外处理焦点、键盘与多屏居中，
//! 收益抵不过成本。

use gpui::Window;

/// 服务运行期间的退出确认。
///
/// `running` 为 0 时没有东西要停，直接放行，不打扰用户。
pub fn confirm_quit(window: &Window, running: usize) -> bool {
    if running == 0 {
        return true;
    }
    confirm_on_window(window, running)
}

#[cfg(windows)]
fn confirm_on_window(window: &Window, running: usize) -> bool {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use std::ffi::c_void;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        IDYES, MB_DEFBUTTON2, MB_ICONWARNING, MB_YESNO, MessageBoxW,
    };
    use windows::core::PCWSTR;

    /// MessageBox 要宽字符指针，结尾必须带终止符。
    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(std::iter::once(0)).collect()
    }

    // 挂到面板上：否则对话框会跑到屏幕中央，还可能被 topmost 的面板压住
    let parent = HasWindowHandle::window_handle(window)
        .ok()
        .and_then(|handle| match handle.as_raw() {
            RawWindowHandle::Win32(handle) => Some(HWND(handle.hwnd.get() as *mut c_void)),
            _ => None,
        });

    let message = wide(&format!(
        "{running} 个服务仍在运行，退出将立刻停止全部服务。\n\n确定要退出吗？"
    ));
    let caption = wide("动画管理服务");

    // 默认按钮放在「否」：这个对话框是为了拦住误触，回车不该直接退出
    let answer = unsafe {
        MessageBoxW(
            parent,
            PCWSTR(message.as_ptr()),
            PCWSTR(caption.as_ptr()),
            MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2,
        )
    };
    answer == IDYES
}

#[cfg(not(windows))]
fn confirm_on_window(_: &Window, _: usize) -> bool {
    true
}
