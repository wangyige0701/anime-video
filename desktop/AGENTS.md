# Desktop 桌面托盘开发约定

## 适用范围

本文件适用于 `desktop/` 下的 Rust 桌面端实现。仓库根 `AGENTS.md` 的跨项目、文档同步和格式要求仍然有效；涉及 server CLI 命令、输出结构或运行入口时，还必须同时遵循 `server/AGENTS.md` 并更新 `server/cli.md`。

桌面端是独立 Cargo 项目，不属于 pnpm workspace。它只负责托盘交互、状态展示和调用 server CLI，不直接实现服务生命周期管理，也不得直接修改 manager 状态或 `.video.json`。

## 当前结构

```text
desktop/
├── assets/
│   ├── icon.png           # 面板标题图标和 EXE 图标源文件
│   ├── icon.ico           # 从 icon.png 生成的 Windows EXE 图标资源
│   ├── icon_64.png        # Windows 托盘图标
│   └── loading.svg        # 操作及刷新加载动画
├── src/
│   ├── main.rs            # GPUI 应用入口和资源注册
│   ├── tray.rs            # 托盘图标、隐藏宿主窗口、状态预取和浮层生命周期
│   ├── panel.rs           # 浮层 UI、交互状态及服务/目录操作
│   ├── position.rs        # 多显示器 DPI、托盘定位、置顶和显隐 Win32 适配
│   ├── dialog.rs          # 退出确认等系统模态对话框
│   ├── notification.rs    # Windows Runtime Toast 启动通知
│   ├── folder_picker.rs   # Windows IFileOpenDialog 目录选择器
│   ├── instance.rs         # Windows 单实例命名互斥体
│   ├── config.rs          # 开发/正式环境配置文件定位与读取
│   ├── logging.rs         # 桌面端启动、命令执行和异常日志
│   ├── cli.rs             # server CLI 调用、JSON 解析和桌面端领域类型
│   ├── state.rs           # 跨浮层实例共享的状态与服务配置（监听地址、日志目录）缓存
│   └── assets.rs          # GPUI 文件资源加载器
├── build.rs               # Windows EXE 图标和版本资源嵌入
├── Cargo.toml
└── Cargo.lock
```

`main.rs` 必须保持为薄入口。新增功能应放入职责对应的模块，不把平台调用、CLI 管理或大段 UI 重新堆入入口文件。

## 托盘与窗口生命周期

- `tray::install()` 创建托盘图标和不可见的 1x1 GPUI 宿主窗口。宿主窗口用于维持应用事件循环，不能作为可见主窗口。
- GPUI 创建前读取配置并注册 `application.appUserModelId`；开发环境读取仓库根 `config.yaml`，正式环境读取 EXE 同级 `server/config.yaml`。托盘创建完成后，在事件循环稳定后发送 Windows Runtime Toast 启动通知。应用标识快捷方式由安装程序注册，桌面端不创建快捷方式。
- Toast 使用安装器注册的 AUMID，并在通知 XML 中使用应用目录下的 `icon.png` 作为 `appLogoOverride`；发送前记录 Windows 应用通知开关状态，不能绕过系统的勿扰模式或通知设置。
- 左键和右键都通过 `TrayIconEvent::Click` 打开或关闭同一个浮层。必须在 `MouseButtonState::Up` 时处理点击；在 `Down` 时创建窗口会与系统托盘的鼠标抬起和焦点切换竞争，导致浮层刚创建就因失焦关闭。
- 浮层使用 `WindowKind::PopUp`。已有浮层再次收到托盘点击时直接关闭；浮层激活后失焦也直接关闭。
- 打开浮层必须先使用缓存快照立即渲染，再异步刷新。不能把首次展示阻塞在 CLI 查询上，也不能每次打开时先显示无状态页面。
- `CachedState` 跨浮层实例保存服务快照、目录和 `RuntimeConfig`（两个服务的监听地址、日志根目录）。应用启动后预取状态与配置；成功的服务操作也要更新缓存，使浮层关闭不影响后续展示。配置只在启动时读一次，改端口要重开桌面端。
- 服务 CLI 操作在后台执行器中运行。面板只是管理界面，隐藏或关闭浮层不能主动终止已经开始的服务命令。
- 应用退出时由 `on_app_quit` 发起全局 `stop`。退出钩子不能同步阻塞 GPUI 主线程；CLI manager 负责后续优雅停止及超时回收 worker。

## 浮层定位与层级

- 托盘事件提供的是物理屏幕坐标。`position::beside_tray_icon()` 按托盘所在显示器的有效 DPI 转换 GPUI 逻辑尺寸，并把浮层右下角放在托盘图标左上方附近。
- 浮层创建后通过 `bring_to_front_and_align()` 使用实际 HWND 尺寸再次校准并设置为 `HWND_TOPMOST`。窗口边界变化时也要重新对齐，保证目录数量改变高度后仍锚定托盘图标。
- 多显示器映射依赖 Win32 枚举显示器顺序与 `cx.displays()`。调整定位算法时必须在主屏、副屏、不同 DPI 和任务栏位置下实测，不能只按单屏 100% 缩放计算。
- `TRAY_GAP` 控制面板和托盘图标间距。修改时要保持托盘图标可见，不得让浮层覆盖图标。
- 非 Windows 实现仅提供可编译降级；本项目实际桌面体验和目录选择功能以 Windows 为目标。

## 面板交互

- 面板标题和所有用户可见文本使用中文。面板定位为轻量托盘控制器，保持紧凑，避免加入说明型长文本或扩大为常规桌面主窗口。
- 全局启动只操作当前可启动的服务；全局停止和重启只操作当前运行中的服务。单项服务未运行时，停止和重启必须禁用。
- `busy` 表示修改操作，`refreshing` 表示只读刷新，两者不可混为同一状态。`PendingOperation` 决定具体按钮的加载动画，避免所有按钮同时显示加载态。
- 普通重启和刷新按钮使用 Segoe Fluent Icons 的刷新图标；加载状态统一使用 `assets/loading.svg` 并旋转。不要新增另一套无箭头圆环。当前动画周期为 1200ms。
- 面板只保留一份 `RuntimeConfig` 快照（`state.rs`），来自一次 `config --json`：两个服务的监听地址 + 日志根目录。端口、协议和日志目录都以配置为准，不在桌面端写死默认值；监听地址 `0.0.0.0`、`::` 和 `[::]` 必须转换成 `localhost` 才是可点击的 URL。
- 服务行左侧信息区（状态点、服务名、状态文字）悬浮显示该服务**运行中**的监听地址，如 `http://localhost:3020`。只有 `running` 才给地址：配置里的端口不等于进程实际在监听，停止时显示会误导。不要把这个提示挂到整行上，右侧操作按钮各有自己的提示。
- Web 入口只在网页服务状态为 `running` 且已有配置快照时显示。
- 失焦关闭由 `TrayPanel::watch_foreground_loss()` 的轮询负责：面板打开 700ms 后每 250ms 用 `position::is_foreground()`（Windows 下比较 `GetForegroundWindow()` 与面板 HWND）判断，不是面板、也不是目录弹窗就 `close()`。**不要改回只依赖 `observe_window_activation`**：GPUI 的激活状态在被别的窗口或桌面抢走焦点时未必更新，回调不触发就会出现「点面板外部不收起、要鼠标重新进出一次」的问题。鼠标仍停在面板上、或路径输入模态框开着时豁免。
- 点 Web 入口打开浏览器后必须立即 `close()` 收起面板：此时鼠标停在按钮上，失焦检查会因「指针仍在面板内」而豁免，面板会一直盖住新页面。不要为了这个问题放宽失焦判据——同一段逻辑还服务于输入法候选框、目录选择器等「失活但不该关」的场景。
- 「退出」在服务仍在运行时必须先走 `dialog::confirm_quit()` 的二次确认（系统 `MessageBoxW`，默认按钮为「否」）：一次误触会停掉全部服务。没有运行中的服务时直接放行，不打扰用户。`on_app_quit` 里的停服务逻辑保持不变。
- 证书按钮位于头部刷新左侧，按 `cert status --json` 的三态决定动作：已信任只提示、已签发未信任只注册、还没签发先签再注册。可信注册必须由 Windows 的确认框完成，代码里不得绕过或直接写根存储；证书本身的签发由安装版首次 `start` 自动完成（`server/cli/ensure-certificates.ts`）。
- 日志按钮打开 `logging.directory` 下对应 component 的目录（接口服务 `app`、网页服务 `web`），并且必须**进入**该目录：用 `open_with_system`，不能用 `reveal_path`——后者对目录是「在上一级里选中它」，资源管理器会停在父目录。目录不存在时不要 `create_dir_all`，只提示「还没有日志」并**带上完整路径**；建空目录会让人以为日志位置错了（旧版的 `logs/web` 就是这么来的）。日志目录命名必须继续与 server 日志组件约定一致。
- **日志根目录一律取 `config --json` 里的 `runtime.logRoot`**，不要在桌面端用 `application_root().join("logs")` 自己拼：`logging.directory` 相对**服务进程的工作目录**（安装态 `应用目录/server`、开发态 `仓库/server`）解析，比 exe 所在的应用根多一级 `server`。曾经按应用根拼，结果「打开日志」停在 `应用目录/logs/app` 这种空目录上。CLI 侧只有 `server/cli/manager/paths.ts` 的 `getServerRoot()` 一处定义，`runtime` 段缺失（旧版 CLI）时才退回 `server_root().join(directory)`。
- 视频目录使用浅灰分区中的扁平单行展开触发区展示标题、紧随标题的目录数量与添加按钮，不再插入独立详情行或卡片；整行使用指针光标，悬浮或展开时以高对比浅色背景高亮并打开独立 Popup 详情面板，入口内容始终在分区内垂直居中。详情窗口的纵向中心与触发区中心对齐，并优先位于主面板右侧，当前显示器右侧空间不足时自动切换到左侧；详情窗口高度变化时必须重新计算位置，底部与主面板底部至少保留安全间距，新增目录导致高度增加时向上扩展；不得通过扩大主窗口制造透明占位区域。鼠标从触发区移向详情窗口时保持显示，移出主面板和详情窗口后延迟关闭。详情面板支持查看完整路径、删除目录和拖拽排序，限制最大高度并在目录较多时滚动；目录列表最后一行不绘制多余的底部分隔线；主面板高度按固定区块实际高度计算，不为目录列表预留空白。添加、删除或排序完成后必须立即刷新标题数量、已展开的详情面板和缓存顺序；删除与排序期间详情面板保持显示，并在对应位置持续展示加载状态。

## 目录选择器

- Windows 目录选择使用 `IFileOpenDialog`，支持多选并限制为已存在的文件系统目录。不能改回会造成堆损坏或按钮无响应的窗口绑定方案。
- COM 对话框必须在独立 `std::thread` 中以 `COINIT_APARTMENTTHREADED` 初始化，并在同一线程完成创建、显示、读取结果和 `CoUninitialize()`。
- `dialog.Show(None)` 不绑定 GPUI Popup 的 HWND。对话框显示期间先取消面板置顶并隐藏面板，返回后再恢复显示和置顶，避免面板覆盖系统对话框。
- 每次打开都通过 `SetFolder` 从系统“视频”目录开始，无法获取时回退到桌面；不能沿用上一次选择位置。
- 用户取消返回 `Ok(None)`，不是错误。所选路径交给 `dir add`；删除仍使用目录索引调用 `dir del`，排序使用 `dir sort` 传递完整目录数组，不直接写配置文件。目录详情中的拖拽只绑定路径区域，操作按钮不参与拖拽；稳定的最终布局行负责命中检测，仅让被挤开的行内容通过 FLIP 位移动画过渡，避免动画位置反向触发换位。只有在详情面板内释放才提交新顺序，提交完成前禁止再次拖拽，拖出面板则恢复原顺序。

## CLI 边界

- Debug 构建在仓库根目录执行 `pnpm run server cli <命令>`。该路径使用 server 的开发启动器和 TypeScript 源码。
- 桌面端调用 `pnpm.cmd`、`node.exe` 和停止服务命令时必须设置 Windows `CREATE_NO_WINDOW`，避免发布托盘程序拉起控制台窗口。
- Release 构建使用 `cargo build --release --manifest-path desktop/Cargo.toml`，生成 `desktop/target/release/desktop.exe`；根目录的 `build:desktop` 脚本根据 `config.yaml` 的 `application.executableName` 将它复制为最终 EXE，`install:runtime` 会将配置版本的 Node.js 安装到 `dist/runtime/node.exe`。`build:installer` 负责复制发布目录，并只将 `hls.node` 与 DLL 放入安装包中的 `server/hls`，使用中文现代向导输出 `dist/动画管理服务安装程序.exe`；安装器负责创建带 AUMID 的快捷方式，桌面端不在运行时创建快捷方式。完整发布运行时仍以托盘 EXE 所在目录为应用根，执行同级 `runtime/node.exe server/cli.js <命令>` 并设置 `NODE_ENV=production` 与内部标记 `ANIME_VIDEO_DESKTOP=1`，不依赖 PATH、pnpm 或 tsx。完整发布目录必须保持配置名称对应的 EXE、`runtime/node.exe` 和 `server/cli.js` 的相对布局。
- `ANIME_VIDEO_ROOT` 可覆盖默认应用根目录；未设置时 Debug 构建以 `CARGO_MANIFEST_DIR` 的父目录为根，Release 构建以当前 EXE 所在目录为根。
- 桌面端日志由 `logging.rs` 在启动最早期初始化：Debug 写入仓库根 `logs/desktop.log`，Release 写入 EXE 同级 `logs/desktop.log`，可用 `ANIME_VIDEO_DESKTOP_LOG_DIR` 覆盖。日志包含 EXE、配置和资源路径、AUMID/Toast Windows API 结果、每次 CLI 命令及其标准输出/错误/退出码，以及未捕获异常；正式版无控制台时必须通过该文件排查启动失败。
- 状态使用 `status --json`，目录使用 `dir list --json`，排序使用 `dir sort`，服务监听地址与日志目录使用 `config --json`（其中 `runtime.serverRoot` / `runtime.logRoot` 是 CLI 解析好的绝对路径，日志目录以它为准）。状态和目录查询彼此独立，当前并行执行以缩短首次加载时间。
- CLI 可能在 stdout 前输出包管理器脚本文本；JSON 解析先尝试完整输出，再从末尾寻找以 `{` 或 `[` 开始的结构化行。改变 CLI 输出时必须同时验证该兼容逻辑。
- 新增桌面功能若需要 server 数据，优先扩展正式 CLI 契约并同步文档，不在桌面端读取 server 内部文件或复制配置解析逻辑。

## 资源与依赖

- 托盘图标通过 `include_bytes!` 编入二进制并由 `image` 解码为 RGBA；面板图片和 SVG 由 `FileAssets` 从文件路径加载。
- 修改或新增资源时要确认开发运行和预期发布目录都能访问。需要完全随二进制分发的资源应使用编译期嵌入，不能只依赖当前工作目录。
- Windows API feature 应按实际使用范围添加到 `Cargo.toml` 的目标依赖中，不把 Windows 专属 crate 提升为无条件依赖。
- 修改依赖后同步提交 `Cargo.toml` 和 `Cargo.lock`。

## 验证

修改 Rust 代码后至少执行：

```powershell
cd desktop
cargo fmt --all
cargo check --offline
cargo test --offline
```

- 桌面端使用指定标识的 Windows 命名互斥体保证单实例；请求启动时不再创建新的长期进程，只发送一条“已启动”Toast 后立即退出。应用标识和快捷方式注册由安装器负责。

涉及 server CLI 契约或启动链时，还要从仓库根目录执行对应真实命令，例如：

```powershell
pnpm run server cli status --json
pnpm run server cli start server
pnpm run server cli status server --json
pnpm run server cli stop server
```

托盘事件、焦点、层级、目录选择器和多显示器定位无法只靠单元测试覆盖。相关修改完成后必须在 Windows 桌面会话中手动验证：

1. 左键和右键都能立即打开浮层，再次点击能关闭。
2. 点击其他窗口后浮层自动隐藏，托盘图标不被浮层覆盖。
3. 服务操作期间关闭浮层不会中断 CLI 命令，再次打开能看到最新状态。
4. 目录选择器位于面板上层，选择与取消按钮都能响应，返回后面板恢复。
5. 主屏和副屏、不同缩放比例下，浮层仍锚定对应托盘图标。

纯文档修改不需要运行 Cargo 验证。修改非 Rust 文件时仍按根 `AGENTS.md` 对相关文件执行 `pnpm exec oxfmt <相关文件>`；Rust 源码使用 `cargo fmt`。
