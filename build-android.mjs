import { access, copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 构建安卓安装包并放进「随包下载目录」。
 *
 * 目的只有一个：`pnpm build` 出来的安装程序，装好之后**服务端的下载页就能直接下到 APK**，
 * 不需要部署后手工往数据目录里拷文件。分发位置是 `dist/server/download/`——
 * `build-installer.mjs` 会把 `dist/server` 整个搬进安装目录，于是它变成 `{app}/server/download`，
 * 服务端在数据目录里找不到包时会回退到这里（见 `server/src/download/info.ts`）。
 *
 * 同时留一份在 `dist/android/`：手动拷到手机、或单独发给人时不用去 gradle 的 build 目录里找。
 *
 * 跳过：`SKIP_ANDROID=1 pnpm build`。没配好 JDK 的机器上跑整条链会停在安卓这一步，
 * 跳过之后桌面端照常出包，只是下载页会显示「尚未提供安装包」。
 */

const rootDirectory = dirname(fileURLToPath(import.meta.url));
const androidDirectory = resolve(rootDirectory, 'android');
const gradleWrapper = resolve(androidDirectory, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
const gradleOutputDirectory = resolve(androidDirectory, 'app', 'build', 'outputs', 'apk', 'release');
const serverDirectory = resolve(rootDirectory, 'dist', 'server');
const archiveDirectory = resolve(rootDirectory, 'dist', 'android');
const downloadDirectory = join(serverDirectory, 'download');
const versionFileName = 'version.json';

if (process.env.SKIP_ANDROID === '1') {
	console.log('SKIP_ANDROID=1，跳过安卓安装包；本次安装程序的下载页将显示「尚未提供安装包」');
	process.exit(0);
}

await requireFile(gradleWrapper, 'Gradle wrapper（android/gradlew.bat）');
// 先构建服务端再跑这个脚本：download 目录要落在 dist/server 里，否则安装器搬不走
await requireDirectory(serverDirectory, '服务端发布目录（先执行 pnpm --filter server build）');

const javaHome = await resolveJavaHome();
await runGradle(javaHome);

const apk = await findBuiltApk();
const fileName = apk.name;
await mkdir(archiveDirectory, { recursive: true });
await mkdir(downloadDirectory, { recursive: true });
await copyFile(apk.path, join(archiveDirectory, fileName));
await copyFile(apk.path, join(downloadDirectory, fileName));
// 下载页与 `/download/version.json` 读它；版本号以 gradle 的 versionName 为准，避免两处各写一份
await writeFile(
	join(downloadDirectory, versionFileName),
	`${JSON.stringify({ version: await readVersionName(), notes: process.env.ANDROID_RELEASE_NOTES ?? '' }, null, '\t')}\n`,
	'utf8',
);

console.log(`安卓安装包已就绪: ${join(downloadDirectory, fileName)}（${await formatSize(apk.path)}）`);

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

/**
 * 找一个能给 Gradle 8.9 用的 JDK（17–22）。
 *
 * Android Studio 2026 自带的 JBR 是 25，Gradle 8.9 启动即报 `Unsupported class file major version 69`，
 * 所以这里不只「找个 java」，还要真的问一次版本。顺序：显式 `JAVA_HOME` → `org.gradle.java.home`
 * → 常见安装位置。本机把 21 装在 `D:\Program Files\Android\jdks`，那是 Android Studio 的默认下载位置。
 */
async function resolveJavaHome() {
	const candidates = [];
	const configured = process.env.JAVA_HOME?.trim();
	if (configured) {
		candidates.push({ path: configured, label: 'JAVA_HOME' });
	}
	const gradleJavaHome = await readGradleJavaHome();
	if (gradleJavaHome) {
		candidates.push({ path: gradleJavaHome, label: 'android/gradle.properties 的 org.gradle.java.home' });
	}
	for (const directory of await guessJavaHomes()) {
		candidates.push({ path: directory, label: '自动探测' });
	}

	const rejected = [];
	for (const candidate of candidates) {
		const version = await readJavaVersion(candidate.path);
		if (version === null) {
			rejected.push(`${candidate.path}（不可用）`);
			continue;
		}
		if (version >= 17 && version <= 22) {
			return candidate.path;
		}
		rejected.push(`${candidate.path}（JDK ${version}）`);
	}

	throw new Error(
		[
			'未找到可用的 JDK（Gradle 8.9 需要 17–22）。',
			rejected.length ? `已尝试：${rejected.join('、')}` : '',
			'处理方式：设置 JAVA_HOME 指向 JDK 21，或在 android/gradle.properties 写 org.gradle.java.home；',
			'临时跳过安卓打包：SKIP_ANDROID=1 pnpm build。详见 android/README.md。',
		]
			.filter(Boolean)
			.join('\n'),
	);
}

async function readGradleJavaHome() {
	const raw = await readFile(resolve(androidDirectory, 'gradle.properties'), 'utf8').catch(() => '');
	const matched = raw.match(/^\s*org\.gradle\.java\.home\s*=\s*(.+)$/m);
	return matched ? matched[1].trim().replace(/\\\\/g, '\\') : null;
}

/** 常见安装位置：Android Studio 下载的 JDK、AS 自带 JBR、`~/.jdks` 下版本号最高的一批 */
async function guessJavaHomes() {
	const localAppData = process.env.LOCALAPPDATA ?? '';
	const guesses = [
		'D:\\Program Files\\Android\\jdks',
		join(localAppData, 'Programs', 'Android Studio', 'jbr'),
		'C:\\Program Files\\Android\\Android Studio\\jbr',
		'C:\\Program Files\\Java\\jdk-21',
		'C:\\Program Files\\Java\\jdk-17',
	];
	const jdksDirectory = join(process.env.USERPROFILE ?? '', '.jdks');
	const entries = await readdir(jdksDirectory, { withFileTypes: true }).catch(() => []);
	for (const entry of entries) {
		if (entry.isDirectory()) {
			guesses.push(join(jdksDirectory, entry.name));
		}
	}
	return guesses.filter(Boolean);
}

/** 解析 `java -version` 的主版本号；拿不到返回 null */
async function readJavaVersion(javaHome) {
	const executable = join(javaHome, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
	try {
		await access(executable, constants.F_OK);
	} catch {
		return null;
	}
	const output = await capture(executable, ['-version']);
	const matched = output.match(/version "(?:1\.)?(\d+)/);
	return matched ? Number(matched[1]) : null;
}

async function runGradle(javaHome) {
	// `in-process` 是为了绕开 Kotlin daemon 在本机偶发崩掉（`daemon has terminated unexpectedly`）；
	// 缓存目录沿用环境里的 GRADLE_USER_HOME，没设再看本机习惯用的 D 盘位置
	const env = { ...process.env, JAVA_HOME: javaHome };
	const gradleHome = process.env.GRADLE_USER_HOME ?? (await existingDirectory('D:\\DevTools\\gradle-home'));
	if (gradleHome) {
		env.GRADLE_USER_HOME = gradleHome;
	}
	const args = ['assembleRelease', '--console=plain', '-Pkotlin.compiler.execution.strategy=in-process'];
	// Windows 上 `gradlew` 是 .bat，必须经 shell 才能执行；交给 `shell` 让 Node 自己拼命令行，
	// 手写 `cmd /c "..."` 会被它再包一层引号，变成把整串当字面量去找
	await run(gradleWrapper, args, {
		cwd: androidDirectory,
		env,
		label: `Gradle assembleRelease（JDK: ${javaHome}）`,
		shell: process.platform === 'win32',
	});
}

async function findBuiltApk() {
	let newest = null;
	for (const entry of await readdir(gradleOutputDirectory, { withFileTypes: true }).catch(() => [])) {
		if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.apk')) {
			continue;
		}
		// debug 包体积是正式包的十几倍，误发出去就是事故；只认 release 目录里的非 debug 产物
		if (entry.name.toLowerCase().includes('-debug')) {
			continue;
		}
		const path = join(gradleOutputDirectory, entry.name);
		const fileStat = await stat(path);
		if (!newest || fileStat.mtimeMs > newest.stat.mtimeMs) {
			newest = { path, name: entry.name, stat: fileStat };
		}
	}
	if (!newest) {
		throw new Error(`Gradle 没有产出 APK: ${gradleOutputDirectory}`);
	}
	return newest;
}

async function readVersionName() {
	const raw = await readFile(resolve(androidDirectory, 'app', 'build.gradle.kts'), 'utf8');
	const matched = raw.match(/versionName\s*=\s*"([^"]+)"/);
	return matched ? matched[1] : null;
}

async function existingDirectory(path) {
	const found = await stat(path).catch(() => null);
	return found?.isDirectory() ? path : undefined;
}

async function formatSize(path) {
	const bytes = (await stat(path)).size;
	return `${(bytes / 1024).toFixed(0)} KB`;
}

function run(command, args, { cwd, env, label, shell = false }) {
	return new Promise((resolveRun, rejectRun) => {
		console.log(`> ${label}`);
		const child = spawn(command, args, { cwd, env, stdio: 'inherit', windowsHide: true, shell });
		child.once('error', rejectRun);
		child.once('close', (code) => {
			if (code === 0) {
				resolveRun();
				return;
			}
			rejectRun(new Error(`${label} 失败，退出码: ${code ?? '未知'}`));
		});
	});
}

function capture(command, args) {
	return new Promise((resolveCapture) => {
		const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
		let output = '';
		child.stdout?.on('data', (chunk) => (output += chunk));
		child.stderr?.on('data', (chunk) => (output += chunk));
		child.once('error', () => resolveCapture(''));
		child.once('close', () => resolveCapture(output));
	});
}
