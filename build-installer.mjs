import { access, cp, mkdir, readdir, readFile, rm, writeFile, copyFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const rootDirectory = dirname(fileURLToPath(import.meta.url));
const distDirectory = resolve(rootDirectory, 'dist');
const stagingDirectory = resolve(distDirectory, '.installer-staging');
const applicationDirectory = resolve(stagingDirectory, 'app');
const config = YAML.parse(await readFile(resolve(rootDirectory, 'config.yaml'), 'utf8'));
const packageInfo = JSON.parse(await readFile(resolve(rootDirectory, 'package.json'), 'utf8'));
const executableName = config.application?.executableName?.value;
const applicationId = config.application?.appUserModelId?.value;

if (typeof executableName !== 'string' || !/^[A-Za-z0-9_-]+$/.test(executableName)) {
	throw new Error('config.yaml 中 application.executableName 必须是合法文件名');
}
if (typeof applicationId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(applicationId)) {
	throw new Error('config.yaml 中 application.appUserModelId 必须是合法应用标识');
}

const executableSource = resolve(distDirectory, `${executableName}.exe`);
const serverSource = resolve(distDirectory, 'server');
const runtimeSource = resolve(distDirectory, 'runtime');
const hlsSource = resolve(rootDirectory, 'hls', 'build');
const installerIconSource = resolve(rootDirectory, 'desktop', 'assets', 'icon.ico');
const notificationIconSource = resolve(rootDirectory, 'desktop', 'assets', 'icon.png');
const installerLanguageSource = resolve(rootDirectory, 'installer', 'ChineseSimplified.isl');
const executableTarget = join(applicationDirectory, `${executableName}.exe`);
const serverTarget = join(applicationDirectory, 'server');
const runtimeTarget = join(applicationDirectory, 'runtime');
const hlsTarget = join(serverTarget, 'hls');
const installerLanguageTarget = join(stagingDirectory, 'ChineseSimplified.isl');

await requireFile(executableSource, '桌面端 EXE');
await requireDirectory(serverSource, '服务端发布目录');
await requireDirectory(runtimeSource, 'Node.js 运行时目录');
await requireFile(join(hlsSource, 'hls.node'), 'HLS 原生模块');

await rm(stagingDirectory, { recursive: true, force: true });
await mkdir(applicationDirectory, { recursive: true });
await requireFile(installerIconSource, '安装器图标');
await requireFile(notificationIconSource, 'Toast 图标');
await requireFile(installerLanguageSource, '安装器中文语言文件');
await copyFile(executableSource, executableTarget);
await copyFile(notificationIconSource, join(applicationDirectory, 'icon.png'));
await copyServerWithoutHls(serverSource, serverTarget);
await cp(runtimeSource, runtimeTarget, { recursive: true });
await mkdir(hlsTarget, { recursive: true });
await copyFile(installerLanguageSource, installerLanguageTarget);

for (const entry of await readdir(hlsSource, { withFileTypes: true })) {
	if (!entry.isFile()) {
		continue;
	}
	if (entry.name.toLowerCase() !== 'hls.node' && !entry.name.toLowerCase().endsWith('.dll')) {
		continue;
	}
	await copyFile(join(hlsSource, entry.name), join(hlsTarget, entry.name));
}

const scriptPath = resolve(stagingDirectory, 'installer.iss');
await writeFile(
	scriptPath,
	createInnoScript({
		executableName,
		applicationId,
		version: packageInfo.version,
		iconPath: installerIconSource,
		languagePath: installerLanguageTarget,
	}),
	'utf8',
);

const compiler = await findInnoSetupCompiler();
await run(compiler, [scriptPath]);
await rm(stagingDirectory, { recursive: true, force: true });
const bundledApks = await listBundledApks();
if (bundledApks.length) {
	console.log(`安装包已包含安卓安装包: ${bundledApks.join('、')}（装好后下载页可直接下载）`);
} else {
	console.warn(
		'注意：dist/server/download 下没有 APK，本次安装包的下载页会显示「尚未提供安装包」；' +
			'需要包含时先运行 pnpm run build:android（或直接重跑 pnpm build）',
	);
}
console.log(`安装包已生成到 ${join(distDirectory, '动画管理服务安装程序.exe')}`);

/**
 * 安装包里带了哪些 APK。
 *
 * 只做提示、不拦截：`copyServerWithoutHls` 会把 `dist/server` 整个搬进安装目录，
 * 所以判断依据就是源目录里有没有 `.apk`。没配安卓环境的机器上桌面端照样能出包。
 */
async function listBundledApks() {
	const entries = await readdir(join(serverSource, 'download')).catch(() => []);
	return entries.filter((entry) => entry.toLowerCase().endsWith('.apk'));
}

async function requireFile(path, label) {
	try {
		await access(path, constants.F_OK);
	} catch {
		throw new Error(`缺少${label}: ${path}`);
	}
}

async function requireDirectory(path, label) {
	await requireFile(path, label);
}

async function copyServerWithoutHls(source, target) {
	await mkdir(target, { recursive: true });
	for (const entry of await readdir(source, { withFileTypes: true })) {
		if (entry.name === 'hls') {
			continue;
		}
		await cp(join(source, entry.name), join(target, entry.name), { recursive: true });
	}
}

async function findInnoSetupCompiler() {
	const candidates = [
		process.env.ISCC_PATH,
		'D:\\DevTools\\InnoSetup\\ISCC.exe',
		'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
		'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
		...(process.env.PATH ?? '')
			.split(';')
			.filter(Boolean)
			.map((directory) => join(directory, 'iscc.exe')),
	].filter(Boolean);

	for (const candidate of candidates) {
		try {
			await access(candidate, constants.F_OK);
			return candidate;
		} catch {}
	}

	throw new Error('未找到 Inno Setup 编译器，请安装 Inno Setup 6，或通过 ISCC_PATH 指定 ISCC.exe 路径');
}

function run(command, args) {
	return new Promise((resolveRun, rejectRun) => {
		const child = spawn(command, args, {
			cwd: rootDirectory,
			stdio: 'inherit',
			windowsHide: true,
		});
		child.once('error', rejectRun);
		child.once('close', (code) => {
			if (code === 0) {
				resolveRun();
				return;
			}
			rejectRun(new Error(`Inno Setup 编译失败，退出码: ${code ?? '未知'}`));
		});
	});
}

function createInnoScript({ executableName, applicationId, version, iconPath, languagePath }) {
	const executable = `${executableName}.exe`;
	return `; 由 build-installer.mjs 生成，勿直接修改
[Setup]
AppId=${applicationId}
AppName=动画管理服务
AppVersion=${version}
AppComments=轻量级托盘服务管理工具
SetupIconFile=${iconPath}
AppPublisher=动画管理服务
DefaultDirName={localappdata}\\Programs\\动画管理服务
DefaultGroupName=动画管理服务
DisableProgramGroupPage=yes
DisableWelcomePage=no
DisableDirPage=no
PrivilegesRequired=lowest
ArchitecturesInstallIn64BitMode=x64compatible
ArchitecturesAllowed=x64compatible
WizardResizable=yes
WizardSizePercent=110
CloseApplications=yes
RestartApplications=no
ShowLanguageDialog=no
OutputDir=${distDirectory}
OutputBaseFilename=动画管理服务安装程序
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName=动画管理服务

[Languages]
Name: "chinesesimp"; MessagesFile: "${languagePath}"

[Files]
Source: "${applicationDirectory}\\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "附加快捷方式:"; Flags: unchecked

[Icons]
Name: "{autoprograms}\\动画管理服务"; Filename: "{app}\\${executable}"; WorkingDir: "{app}"; IconFilename: "{app}\\${executable}"; AppUserModelID: "${applicationId}"
Name: "{userdesktop}\\动画管理服务"; Filename: "{app}\\${executable}"; WorkingDir: "{app}"; IconFilename: "{app}\\${executable}"; AppUserModelID: "${applicationId}"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\\Classes\\AppUserModelId\\${applicationId}"; ValueType: string; ValueName: "DisplayName"; ValueData: "动画管理服务"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\\Classes\\AppUserModelId\\${applicationId}"; ValueType: string; ValueName: "IconUri"; ValueData: "{app}\\icon.png"
Root: HKCU; Subkey: "Software\\Classes\\AppUserModelId\\${applicationId}"; ValueType: string; ValueName: "IconBackgroundColor"; ValueData: "#1677FF"

[Run]
Filename: "{app}\\${executable}"; Description: "启动动画管理服务"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}"
`;
}
