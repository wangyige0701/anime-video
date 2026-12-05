use gpui::{App, Bounds, DisplayId, Pixels, Point, Window, point, px, size};
use tray_icon::Rect;

const TRAY_GAP: i32 = -2;
pub const DIRECTORY_PANEL_WIDTH: f32 = 260.0;
const DIRECTORY_PANEL_GAP: f32 = 8.0;
const DIRECTORY_PANEL_MARGIN: f32 = 8.0;
const DIRECTORY_PANEL_BOTTOM_GAP: f32 = 8.0;

pub struct TrayPlacement {
    pub bounds: Bounds<Pixels>,
    pub display_id: Option<DisplayId>,
}

#[cfg(windows)]
pub fn bring_to_front_and_align(window: &Window, tray_rect: Rect) {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use std::ffi::c_void;
    use windows::Win32::{
        Foundation::{HWND, RECT},
        UI::WindowsAndMessaging::{GetWindowRect, HWND_TOPMOST, SWP_NOSIZE, SetWindowPos},
    };

    let Ok(handle) = HasWindowHandle::window_handle(window) else {
        return;
    };
    let RawWindowHandle::Win32(handle) = handle.as_raw() else {
        return;
    };
    let hwnd = HWND(handle.hwnd.get() as *mut c_void);
    let mut bounds = RECT::default();
    if unsafe { GetWindowRect(hwnd, &mut bounds) }.is_err() {
        return;
    }

    let width = bounds.right - bounds.left;
    let height = bounds.bottom - bounds.top;
    let x = tray_rect.position.x as i32 - width - TRAY_GAP;
    let y = tray_rect.position.y as i32 - height - TRAY_GAP;
    let _ = unsafe { SetWindowPos(hwnd, Some(HWND_TOPMOST), x, y, 0, 0, SWP_NOSIZE) };
}

#[cfg(not(windows))]
pub fn bring_to_front_and_align(_: &Window, _: Rect) {}

/// 该窗口此刻是不是系统前台窗口。
///
/// 不用 `window.is_window_active()`：GPUI 的激活状态只在点击本窗口时可靠更新，
/// 被别的窗口（含桌面）抢走焦点时它可能仍返回 true，于是「点面板外部」不会触发关闭。
/// 直接问系统前台窗口更贴近用户看到的事实。
#[cfg(windows)]
pub fn is_foreground(window: &Window) -> bool {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use std::ffi::c_void;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

    let Ok(handle) = HasWindowHandle::window_handle(window) else {
        // 拿不到句柄时按「仍是前台」处理：宁可面板晚一点关，也不要它在打开瞬间被关掉
        return true;
    };
    let RawWindowHandle::Win32(handle) = handle.as_raw() else {
        return true;
    };
    let hwnd = HWND(handle.hwnd.get() as *mut c_void);
    unsafe { GetForegroundWindow() == hwnd }
}

#[cfg(not(windows))]
pub fn is_foreground(window: &Window) -> bool {
    window.is_window_active()
}

#[cfg(windows)]
pub fn set_topmost_without_activation(window: &Window) {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use std::ffi::c_void;
    use windows::Win32::{
        Foundation::HWND,
        UI::WindowsAndMessaging::{
            HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SetWindowPos,
        },
    };

    let Ok(handle) = HasWindowHandle::window_handle(window) else {
        return;
    };
    let RawWindowHandle::Win32(handle) = handle.as_raw() else {
        return;
    };
    let hwnd = HWND(handle.hwnd.get() as *mut c_void);
    let _ = unsafe {
        SetWindowPos(
            hwnd,
            Some(HWND_TOPMOST),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        )
    };
}

#[cfg(not(windows))]
pub fn set_topmost_without_activation(_: &Window) {}

#[cfg(windows)]
pub fn move_window_to(window: &Window, origin: Point<Pixels>) {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use std::ffi::c_void;
    use windows::Win32::{
        Foundation::HWND,
        UI::WindowsAndMessaging::{SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER, SetWindowPos},
    };

    let Ok(handle) = HasWindowHandle::window_handle(window) else {
        return;
    };
    let RawWindowHandle::Win32(handle) = handle.as_raw() else {
        return;
    };
    let hwnd = HWND(handle.hwnd.get() as *mut c_void);
    let scale_factor = window.scale_factor();
    let x = (f32::from(origin.x) * scale_factor).round() as i32;
    let y = (f32::from(origin.y) * scale_factor).round() as i32;
    let _ = unsafe {
        SetWindowPos(
            hwnd,
            None,
            x,
            y,
            0,
            0,
            SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOZORDER,
        )
    };
}

#[cfg(not(windows))]
pub fn move_window_to(_: &Window, _: Point<Pixels>) {}

#[cfg(windows)]
pub fn set_topmost_handle(handle: Option<isize>, topmost: bool) {
    use std::ffi::c_void;
    use windows::Win32::{
        Foundation::HWND,
        UI::WindowsAndMessaging::{
            HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
            SetForegroundWindow, SetWindowPos,
        },
    };

    let Some(handle) = handle else {
        return;
    };
    let hwnd = HWND(handle as *mut c_void);
    let insert_after = if topmost {
        HWND_TOPMOST
    } else {
        HWND_NOTOPMOST
    };
    let _ = unsafe {
        SetWindowPos(
            hwnd,
            Some(insert_after),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        )
    };
    if topmost {
        let _ = unsafe { SetForegroundWindow(hwnd) };
    }
}

#[cfg(not(windows))]
pub fn set_topmost_handle(_: Option<isize>, _: bool) {}

#[cfg(windows)]
pub fn set_visible_handle(handle: Option<isize>, visible: bool) {
    use std::ffi::c_void;
    use windows::Win32::{
        Foundation::HWND,
        UI::WindowsAndMessaging::{SW_HIDE, SW_SHOWNOACTIVATE, ShowWindow},
    };

    let Some(handle) = handle else {
        return;
    };
    let command = if visible { SW_SHOWNOACTIVATE } else { SW_HIDE };
    let _ = unsafe { ShowWindow(HWND(handle as *mut c_void), command) };
}

#[cfg(not(windows))]
pub fn set_visible_handle(_: Option<isize>, _: bool) {}

#[cfg(windows)]
pub fn window_handle(window: &Window) -> Option<isize> {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};

    let handle = HasWindowHandle::window_handle(window).ok()?;
    match handle.as_raw() {
        RawWindowHandle::Win32(handle) => Some(handle.hwnd.get()),
        _ => None,
    }
}

#[cfg(not(windows))]
pub fn window_handle(_: &Window) -> Option<isize> {
    None
}

#[cfg(windows)]
pub fn beside_tray_icon(
    tray_rect: Rect,
    panel_width: f32,
    panel_height: f32,
    cx: &App,
) -> TrayPlacement {
    use std::{ffi::c_void, mem};
    use windows::{
        Win32::{
            Foundation::{LPARAM, POINT, RECT},
            Graphics::Gdi::{
                EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITOR_DEFAULTTONEAREST,
                MONITORINFO, MonitorFromPoint,
            },
            UI::{
                HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI},
                WindowsAndMessaging::USER_DEFAULT_SCREEN_DPI,
            },
        },
        core::BOOL,
    };

    unsafe extern "system" fn collect_monitor(
        monitor: HMONITOR,
        _: HDC,
        _: *mut RECT,
        data: LPARAM,
    ) -> BOOL {
        let monitors = data.0 as *mut Vec<HMONITOR>;
        unsafe { (*monitors).push(monitor) };
        BOOL(1)
    }

    let tray_center = POINT {
        x: (tray_rect.position.x + f64::from(tray_rect.size.width) / 2.0) as i32,
        y: (tray_rect.position.y + f64::from(tray_rect.size.height) / 2.0) as i32,
    };
    let monitor = unsafe { MonitorFromPoint(tray_center, MONITOR_DEFAULTTONEAREST) };

    let mut monitor_info: MONITORINFO = unsafe { mem::zeroed() };
    monitor_info.cbSize = mem::size_of::<MONITORINFO>() as u32;
    let has_monitor_info = unsafe { GetMonitorInfoW(monitor, &mut monitor_info) }.as_bool();
    if !has_monitor_info {
        return centered(panel_width, panel_height, cx);
    }

    let mut dpi_x = USER_DEFAULT_SCREEN_DPI;
    let mut dpi_y = USER_DEFAULT_SCREEN_DPI;
    let _ = unsafe { GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y) };
    let scale = dpi_x as f32 / USER_DEFAULT_SCREEN_DPI as f32;
    let panel_width_physical = panel_width * scale;
    let panel_height_physical = panel_height * scale;
    let tray_left = tray_rect.position.x as f32;
    let tray_top = tray_rect.position.y as f32;
    let x = tray_left - panel_width_physical - TRAY_GAP as f32;
    let y = tray_top - panel_height_physical - TRAY_GAP as f32;

    let mut monitors = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(
            None,
            None,
            Some(collect_monitor),
            LPARAM((&mut monitors as *mut Vec<HMONITOR>).cast::<c_void>() as isize),
        );
    }
    let display_id = monitors
        .iter()
        .position(|candidate| *candidate == monitor)
        .and_then(|index| cx.displays().get(index).map(|display| display.id()));

    TrayPlacement {
        bounds: Bounds::new(
            point(px(x / scale), px(y / scale)),
            size(px(panel_width), px(panel_height)),
        ),
        display_id,
    }
}

#[cfg(not(windows))]
pub fn beside_tray_icon(_: Rect, panel_width: f32, panel_height: f32, cx: &App) -> TrayPlacement {
    centered(panel_width, panel_height, cx)
}

pub fn beside_directory_trigger(
    window: &Window,
    trigger_y: f32,
    trigger_height: f32,
    panel_height: f32,
    cx: &App,
) -> TrayPlacement {
    let main_bounds = window.bounds();
    let display = window.display(cx);
    let display_bounds = display
        .as_ref()
        .map(|display| display.bounds())
        .unwrap_or(main_bounds);
    let right_x = main_bounds.right() + px(DIRECTORY_PANEL_GAP);
    let left_x = main_bounds.left() - px(DIRECTORY_PANEL_GAP + DIRECTORY_PANEL_WIDTH);
    let x =
        if right_x + px(DIRECTORY_PANEL_WIDTH + DIRECTORY_PANEL_MARGIN) <= display_bounds.right() {
            right_x
        } else {
            left_x.max(display_bounds.left() + px(DIRECTORY_PANEL_MARGIN))
        };
    let desired_y = main_bounds.top() + px(trigger_y + trigger_height / 2.0 - panel_height / 2.0);
    let minimum_y = display_bounds.top() + px(DIRECTORY_PANEL_MARGIN);
    let display_maximum_y = display_bounds.bottom() - px(DIRECTORY_PANEL_MARGIN + panel_height);
    let main_maximum_y = main_bounds.bottom() - px(DIRECTORY_PANEL_BOTTOM_GAP + panel_height);
    let maximum_y = display_maximum_y.min(main_maximum_y);
    let y = desired_y.max(minimum_y).min(maximum_y.max(minimum_y));

    TrayPlacement {
        bounds: Bounds::new(
            point(x, y),
            size(px(DIRECTORY_PANEL_WIDTH), px(panel_height)),
        ),
        display_id: display.map(|display| display.id()),
    }
}

fn centered(panel_width: f32, panel_height: f32, cx: &App) -> TrayPlacement {
    TrayPlacement {
        bounds: Bounds::centered(None, size(px(panel_width), px(panel_height)), cx),
        display_id: None,
    }
}
