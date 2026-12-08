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
    server: EndpointConfig,
    web: EndpointConfig,
    logging: LoggingConfig,
    /// CLI 给出的运行时路径。旧版本 CLI 没有这一段，缺省时按 server 根目录自行解析。
    #[serde(default)]
    runtime: Option<RuntimePaths>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RuntimePaths {
    log_root: PathBuf,
}

#[derive(Deserialize)]
struct EndpointConfig {
    protocol: String,
    host: String,
    port: u16,
}

#[derive(Deserialize)]
struct LoggingConfig {
    directory: String,
}

/// `config --json` 里面板会用到的部分：两个服务的监听地址和日志根目录。
///
/// 端口、协议和日志目录都以配置为准，桌面端不复制一份默认值——改 `config.yaml`
/// 或者用环境变量覆盖端口之后，面板显示的地址必须跟着变。
#[derive(Clone, Debug, Default)]
pub struct RuntimeConfig {
    pub api_url: String,
    pub web_url: String,
    pub log_root: PathBuf,
}

impl RuntimeConfig {
    pub fn service_url(&self, service: Service) -> &str {
        match service {
            Service::Api => &self.api_url,
            Service::Web => &self.web_url,
        }
    }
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

pub fn load_runtime_config() -> Result<RuntimeConfig, String> {
    let response: ConfigResponse = parse_json(&run_cli(&["config", "--json"])?)?;
    // 日志根以 CLI 解析出的绝对路径为准：服务进程的工作目录是 server 根，
    // 不是 exe 所在目录，桌面端自己拼会差一级。
    let log_root = response
        .runtime
        .map(|runtime| runtime.log_root)
        .unwrap_or_else(|| resolve_log_root(&response.logging.directory));
    Ok(RuntimeConfig {
        api_url: endpoint_url(&response.server),
        web_url: endpoint_url(&response.web),
        log_root,
    })
}

/// 监听地址换成浏览器/客户端能直接访问的地址。
///
/// `0.0.0.0`、`::`、`[::]` 是「所有网卡」，直接拼进 URL 打不开，换成 `localhost`。
fn endpoint_url(endpoint: &EndpointConfig) -> String {
    let host = match endpoint.host.as_str() {
        "0.0.0.0" | "::" | "[::]" => "localhost",
        host => host,
    };
    format!("{}://{}:{}", endpoint.protocol, host, endpoint.port)
}

/// `logging.directory` 相对路径以**服务进程的工作目录**为基准，也就是 server 根目录
/// （安装后的 `应用目录/server`，开发态的 `仓库/server`），不是 exe 所在的应用根。
/// 服务由 manager 以该目录为 cwd 拉起，日志因此写在 `应用目录/server/logs`。
fn resolve_log_root(directory: &str) -> PathBuf {
    let path = PathBuf::from(directory);
    if path.is_absolute() {
        return path;
    }
    server_root().join(path)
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

/// 某个服务的日志目录：`logging.directory` 下面按 component 分的一级目录。
///
/// 目录不存在时不要创建——空目录会让「打开日志」看起来停在了一个错位置。
/// 调用方先判断存在性再决定是否打开。
pub fn log_directory(service: Service, runtime: Option<&RuntimeConfig>) -> PathBuf {
    let root = runtime
        .map(|runtime| runtime.log_root.clone())
        // 配置还没读到时退回默认 `logs`，只用于「目录还没生成」这类无害判断。
        .unwrap_or_else(|| server_root().join("logs"));
    root.join(service.log_component())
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

/// 服务进程的工作目录：安装态是 `应用目录/server`（安装包把 `dist/server` 搬到这里），
/// 开发态是 `仓库/server`。CLI 入口也在这个目录下（`server/cli.js`），两者必须一致。
fn server_root() -> PathBuf {
    application_root().join("server")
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

#[cfg(test)]
mod tests {
    use super::*;

    fn endpoint(protocol: &str, host: &str, port: u16) -> EndpointConfig {
        EndpointConfig {
            protocol: protocol.to_string(),
            host: host.to_string(),
            port,
        }
    }

    #[test]
    fn wildcard_hosts_become_localhost() {
        for host in ["0.0.0.0", "::", "[::]"] {
            assert_eq!(
                endpoint_url(&endpoint("https", host, 47824)),
                "https://localhost:47824"
            );
        }
    }

    #[test]
    fn concrete_host_is_kept() {
        assert_eq!(
            endpoint_url(&endpoint("http", "192.168.10.6", 47824)),
            "http://192.168.10.6:47824"
        );
    }

    #[test]
    fn absolute_log_directory_is_used_as_is() {
        let absolute = std::env::temp_dir().join("anime-video-logs");
        assert_eq!(resolve_log_root(&absolute.display().to_string()), absolute);
    }

    #[test]
    fn relative_log_directory_follows_server_root() {
        // 服务进程的 cwd 是 server 根，日志落在 `应用目录/server/logs`，不是应用根。
        assert_eq!(
            resolve_log_root("logs"),
            application_root().join("server").join(Path::new("logs"))
        );
    }

    #[test]
    fn cli_runtime_log_root_wins_over_local_resolution() {
        let payload = r#"{
            "server": {"protocol": "https", "host": "0.0.0.0", "port": 47824},
            "web": {"protocol": "https", "host": "0.0.0.0", "port": 47823},
            "logging": {"directory": "logs"},
            "runtime": {"serverRoot": "D:/app/server", "logRoot": "D:/app/server/logs"}
        }"#;
        let response: ConfigResponse = parse_json(payload).expect("配置应可解析");
        assert_eq!(
            response.runtime.map(|runtime| runtime.log_root),
            Some(PathBuf::from("D:/app/server/logs"))
        );
    }

    #[test]
    fn missing_runtime_section_falls_back_to_server_root() {
        // 旧版本 CLI 没有 runtime 段：不能因此加载失败，退回按 server 根解析。
        let payload = r#"{
            "server": {"protocol": "http", "host": "127.0.0.1", "port": 3020},
            "web": {"protocol": "http", "host": "127.0.0.1", "port": 3021},
            "logging": {"directory": "logs"}
        }"#;
        let response: ConfigResponse = parse_json(payload).expect("配置应可解析");
        assert!(response.runtime.is_none());
        assert_eq!(
            resolve_log_root(&response.logging.directory),
            application_root().join("server").join(Path::new("logs"))
        );
    }

    #[test]
    fn service_log_directory_uses_configured_root() {
        let root = std::env::temp_dir().join("anime-video-service-logs");
        let runtime = RuntimeConfig {
            log_root: root.clone(),
            ..Default::default()
        };
        assert_eq!(
            log_directory(Service::Api, Some(&runtime)),
            root.join("app")
        );
        assert_eq!(
            log_directory(Service::Web, Some(&runtime)),
            root.join("web")
        );
    }
}
