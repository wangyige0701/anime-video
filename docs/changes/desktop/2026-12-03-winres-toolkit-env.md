# 桌面端构建允许用环境变量指定 Windows SDK 工具目录

- 日期：2026-12-03
- 模块：desktop
- 类型：修复
- 涉及模块：desktop（build.rs）

## 背景

`desktop/build.rs` 用 `winresource` 把图标与版本信息嵌进 EXE。它默认通过**注册表**定位 Windows SDK
里的 `rc.exe`。这一轮在受限环境里编译时直接失败：

```
thread 'main' panicked at build.rs:14:10:
failed to embed Windows application icon: Os { code: 3, kind: NotFound, message: "系统找不到指定的路径。" }
```

同时可见 `reg.exe` 被安全策略拦截——`winresource` 查不到 SDK 根目录，回落到一个相对路径 `bin\x64\rc.exe`，
自然找不到。设 `RC` 环境变量也不管用，因为它仍然先查注册表。

这不是某台机器的特例：CI、受限容器、SDK 装在非默认位置、注册表被策略收紧，都会踩到同一处。

## 目标与取舍

给一个显式的环境变量出口，**不设时行为与现在完全一致**，不改变正常机器的构建路径，也不把 SDK 版本号写进代码。

没用「探测常见路径」那套：SDK 的版本目录（`10.0.26100.0` 之类）会随安装变化，猜错比报错更难查。

## 涉及文件

| 文件               | 改动                                                | 原因           |
| ------------------ | --------------------------------------------------- | -------------- |
| `desktop/build.rs` | 读 `WINRES_TOOLKIT_PATH`，有值时 `set_toolkit_path` | 绕开注册表查询 |

## 实现要点

`winresource::WindowsResource::set_toolkit_path(&str)` 收的是 SDK 的 `bin\<arch>` 目录（不是 SDK 根目录）。
环境变量指向哪个目录，`rc.exe` 就从哪个目录取；未设置时不调用，`winresource` 保持原有注册表查询。

## 行为变化与兼容性

- 不设变量：与改动前完全一致。
- 设了变量：跳过注册表查询，直接用指定目录。
- 不影响 `cargo build` 的其它环节，也不进发布产物（`build.rs` 只在构建期运行）。

## 验证

- 受限环境（`reg.exe` 被策略拦截）下：
  `WINRES_TOOLKIT_PATH="C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64" cargo build --release`
  → `Finished release profile`，产物 `desktop/target/release/desktop.exe` 更新。
- **未验证**：注册表块被拦以外的失败模式（如 SDK 装在不含 `rc.exe` 的目录），那种情况仍会报原来的错误。

## 关联文档

- `desktop/AGENTS.md` 的构建说明
- `android/README.md` 里关于「JDK 版本必须匹配」的同类经验
