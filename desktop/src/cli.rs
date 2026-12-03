use crate::logging;
use serde::Deserialize;
use std::{
    env,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Service {
    Api,
    Web,
}

impl Service {
    pub fn cli_name(self) -> &'static str {
        match self {
            Self::Api => "server",
            Self::Web => "web",
        }
    }

    pub fn key(self) -> usize {
        match self {
            Self::Api => 0,
            Self::Web => 1,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Api => "接口服务",
            Self::Web => "网页服务",
        }
    }

    pub fn log_component(self) -> &'static str {
        match self {
            Self::Api => "app",
            Self::Web => "web",
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ServiceAction {
    Start,
    Stop,
    Restart,
}

impl ServiceAction {
    fn cli_name(self) -> &'static str {
        match self {
            Self::Start => "start",
            Self::Stop => "stop",
            Self::Restart => "restart",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Start => "启动",
            Self::Stop => "停止",
            Self::Restart => "重启",
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct ServiceStatus {
    pub service: String,
    pub state: String,
}

impl ServiceStatus {
    pub fn stopped(service: Service) -> Self {
        Self {
            service: service.cli_name().to_string(),
            state: "stopped".to_string(),
            ..Default::default()
        }
    }
}

#[derive(Clone, Debug)]
pub struct Snapshot {
    pub api: ServiceStatus,
    pub web: ServiceStatus,
    pub directories: Vec<String>,
}

impl Snapshot {
    pub fn stopped() -> Self {
        Self {
            api: ServiceStatus::stopped(Service::Api),
            web: ServiceStatus::stopped(Service::Web),
            directories: Vec::new(),
        }
    }
}

#[derive(Deserialize)]
struct StatusResponse {
    services: Vec<ServiceStatus>,
}

#[derive(Deserialize)]
struct ConfigResponse {
    web: WebConfig,
}

#[derive(Deserialize)]
struct WebConfig {
    protocol: String,
    host: String,
    port: u16,
}

pub fn load_snapshot() -> Result<Snapshot, String> {
    let (status, directories) = std::thread::scope(|scope| {
        let status = scope.spawn(|| run_cli(&["status", "--json"]));
        let directories = scope.spawn(|| run_cli(&["dir", "list", "--json"]));
        (
            status
                .join()
                .map_err(|_| "状态查询线程意外退出".to_string()),
            directories
                .join()
                .map_err(|_| "目录查询线程意外退出".to_string()),
        )
    });
    let response: StatusResponse = parse_json(&status??)?;
    let directories: Vec<String> = parse_json(&directories??)?;

    let api = response
        .services
        .iter()
        .find(|service| service.service == "server")
        .cloned()
        .unwrap_or_else(|| ServiceStatus::stopped(Service::Api));
    let web = response
        .services
        .iter()
        .find(|service| service.service == "web")
        .cloned()
        .unwrap_or_else(|| ServiceStatus::stopped(Service::Web));

    Ok(Snapshot {
        api,
        web,
        directories,
    })
}

pub fn load_web_url() -> Result<String, String> {
    let response: ConfigResponse = parse_json(&run_cli(&["config", "--json"])?)?;
    let host = match response.web.host.as_str() {
        "0.0.0.0" | "::" | "[::]" => "localhost",
        host => host,
    };
    Ok(format!(
        "{}://{}:{}",
        response.web.protocol, host, response.web.port
    ))
}

pub fn stop_all_services() -> Result<(), String> {
    // 退出钩子运行在 GPUI 主线程，不能同步等待 manager 的 IPC 和 worker 关闭；
    // 交给独立 CLI 进程执行 stop，manager 会继续负责优雅关闭及超时回收。
    let mut command = cli_command();
    command
        .arg(ServiceAction::Stop.cli_name())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    command.spawn().map(|_| ()).map_err(|error| {
        logging::error(format!("退出时启动停止服务命令失败: {error}"));
        format!("无法启动停止服务命令: {error}")
    })
}

pub fn run_service_action(action: ServiceAction, service: Option<Service>) -> Result<(), String> {
    let mut args = vec![action.cli_name()];
    if let Some(service) = service {
        args.push(service.cli_name());
    }
    run_cli(&args).map(|_| ())
}

#[derive(Deserialize)]
struct CertificateStatusResponse {
    ca: CertificateEntry,
}

#[derive(Deserialize)]
struct CertificateEntry {
    exists: bool,
    trusted: Option<bool>,
}

/// 当前用户根存储里这套证书的状态。
///
/// 三种状态对应按钮的三条路径：已信任就什么都不做；签了没信任就只注册；还没签就先签再注册
/// （新机器上没启动过服务时就是这个状态）。
pub enum CertificateState {
    Trusted,
    Present,
    Missing,
}

/// 只读查询，不会弹任何窗口。
pub fn certificate_state() -> Result<CertificateState, String> {
    let response: CertificateStatusResponse = parse_json(&run_cli(&["cert", "status", "--json"])?)?;
    Ok(if response.ca.trusted.unwrap_or(false) {
        CertificateState::Trusted
    } else if response.ca.exists {
        CertificateState::Present
    } else {
        CertificateState::Missing
    })
}

/// 签发证书（CA + 服务器证书，缺什么补什么）。
///
/// 正常路径上这件事由 `start` 首次启动时自动完成（`server/cli/ensure-certificates.ts`）；
/// 面板按钮在「还没启动过服务」时会先走一次这里，让「安装证书」在没有服务的情况下也成立。
pub fn create_certificate() -> Result<(), String> {
    run_cli(&["cert", "create"]).map(|_| ())
}

/// 把 CA 注册到当前用户根存储。
///
/// Windows 会弹一次安全确认框，必须由用户自己点「是」——这一步不能静默完成，
/// 也不能由外部脚本代劳，否则换台机器就没人知道该信任什么。
pub fn install_certificate() -> Result<(), String> {
    run_cli(&["cert", "install"]).map(|_| ())
}

pub fn add_directories(directories: &[String]) -> Result<(), String> {
    let mut args = vec!["dir", "add"];
    args.extend(directories.iter().map(String::as_str));
    run_cli(&args).map(|_| ())
}

pub fn delete_directory(index: usize) -> Result<(), String> {
    let index = index.to_string();
    run_cli(&["dir", "del", &index]).map(|_| ())
}

pub fn sort_directories(directories: &[String]) -> Result<(), String> {
    let mut args = vec!["dir", "sort"];
    args.extend(directories.iter().map(String::as_str));
    run_cli(&args).map(|_| ())
}

pub fn log_directory(service: Service) -> PathBuf {
    application_root()
        .join("logs")
        .join(service.log_component())
}

fn run_cli(args: &[&str]) -> Result<String, String> {
    let mut command = cli_command();
    command.args(args);

    logging::info(format!(
        "执行 CLI: {}，参数: {:?}",
        command_line_display(&command),
        args
    ));

    let output = command.output().map_err(|error| {
        logging::error(format!("执行 CLI 进程失败: {error}"));
        format!("无法执行服务命令: {error}")
    })?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    logging::info(format!(
        "CLI 完成，退出码: {:?}，标准输出: {:?}，标准错误: {:?}",
        output.status.code(),
        stdout,
        stderr
    ));

    if output.status.success() {
        return Ok(stdout);
    }

    let detail = if stderr.is_empty() { stdout } else { stderr };
    let error = if detail.is_empty() {
        format!("服务命令退出，状态码: {}", output.status)
    } else {
        detail
    };
    logging::error(format!("CLI 执行失败: {error}"));
    Err(error)
}

fn command_line_display(command: &Command) -> String {
    format!("{:?}", command)
}

fn cli_command() -> Command {
    if cfg!(debug_assertions) {
        let executable = if cfg!(windows) { "pnpm.cmd" } else { "pnpm" };
        let mut command = Command::new(executable);
        command
            .current_dir(application_root())
            .args(["run", "server", "cli"]);
        hide_console(&mut command);
        logging::info(format!(
            "开发环境 CLI 根目录: {}",
            application_root().display()
        ));
        return command;
    }

    let root = application_root();
    let executable = root
        .join("runtime")
        .join(if cfg!(windows) { "node.exe" } else { "node" });
    let cli_entry = root.join("server").join("cli.js");
    let mut command = Command::new(&executable);
    command
        .current_dir(&root)
        .env("NODE_ENV", "production")
        .env("ANIME_VIDEO_DESKTOP", "1")
        .arg(&cli_entry);
    hide_console(&mut command);
    logging::info(format!(
        "正式环境 CLI 运行时: {}，入口: {}，根目录: {}",
        executable.display(),
        cli_entry.display(),
        root.display()
    ));
    command
}

fn hide_console(command: &mut Command) {
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
}

fn parse_json<T: for<'a> Deserialize<'a>>(output: &str) -> Result<T, String> {
    serde_json::from_str(output)
        .or_else(|_| {
            output
                .lines()
                .rev()
                .find(|line| line.trim_start().starts_with(['{', '[']))
                .ok_or_else(|| "服务命令没有返回结构化数据".to_string())
                .and_then(|line| serde_json::from_str(line).map_err(|error| error.to_string()))
        })
        .map_err(|error| format!("无法读取服务状态: {error}"))
}

fn application_root() -> PathBuf {
    if let Ok(root) = env::var("ANIME_VIDEO_ROOT") {
        return PathBuf::from(root);
    }

    if cfg!(debug_assertions) {
        return Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .expect("desktop 必须位于工作区根目录下")
            .to_path_buf();
    }

    env::current_exe()
        .ok()
        .and_then(|executable| executable.parent().map(Path::to_path_buf))
        .or_else(|| env::current_dir().ok())
        .unwrap_or_else(|| PathBuf::from("."))
}
