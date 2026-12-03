fn main() {
    if std::env::var_os("CARGO_CFG_WINDOWS").is_none() {
        return;
    }

    let mut resource = winresource::WindowsResource::new();
    // 允许用环境变量指定 Windows SDK 的 bin 目录。
    //
    // winresource 默认通过注册表找 rc.exe；注册表被策略限制、SDK 装在非常规位置、
    // 或者在沙箱/CI 里构建时，查注册表要么失败要么被拦，这条是唯一的出口。
    // 不设就保持原有行为，不影响正常机器。
    if let Ok(toolkit) = std::env::var("WINRES_TOOLKIT_PATH") {
        resource.set_toolkit_path(&toolkit);
    }
    resource.set_icon("assets/icon.ico");
    resource.set("FileDescription", "动画管理服务");
    resource.set("ProductName", "动画管理服务");
    resource.set("InternalName", "动画管理服务");
    resource.set("OriginalFilename", "anime-video.exe");
    resource
        .compile()
        .expect("failed to embed Windows application icon");
}
