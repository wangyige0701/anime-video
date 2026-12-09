import { isUndefined } from '@wang-yige/utils';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getDownloadDirectory, readDownloadInfo, resetDownloadCache } from '~server/src/download/info';
import { renderDownloadPage } from '~server/src/download/page';
import { downloadFiles, matchDownloadRoute } from '~server/src/download/route';

const bundled = vi.hoisted(() => ({ root: '' }));

/**
 * `getServerRoot()` 决定「随包目录」（安装后是 `{app}/server/download`）。
 * 测试里指到临时目录，免得真的去扫仓库根，也能自由造「只有随包有包」的场景。
 */
vi.mock('~server/cli/manager/paths', async (importOriginal) => {
	const actual = await importOriginal<typeof import('~server/cli/manager/paths')>();
	return { ...actual, getServerRoot: () => bundled.root };
});

const originalDataDirectory = process.env.ANIME_VIDEO_DATA_DIR;
let dataDirectory = '';
let bundledDirectory = '';

beforeAll(async () => {
	dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-download-'));
	bundledDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-download-bundled-'));
	bundled.root = bundledDirectory;
	process.env.ANIME_VIDEO_DATA_DIR = dataDirectory;
});

afterAll(async () => {
	if (isUndefined(originalDataDirectory)) {
		delete process.env.ANIME_VIDEO_DATA_DIR;
	} else {
		process.env.ANIME_VIDEO_DATA_DIR = originalDataDirectory;
	}
	await fs.rm(dataDirectory, { recursive: true, force: true });
	await fs.rm(bundledDirectory, { recursive: true, force: true });
});

/** 随包目录里的下载目录（`dist/server/download` 安装后所在的位置） */
function getBundledDownloadDirectory() {
	return path.join(bundledDirectory, 'download');
}

async function writeBundledApk(name: string, content: Buffer, version?: { version: string; notes: string }) {
	const directory = getBundledDownloadDirectory();
	await fs.mkdir(directory, { recursive: true });
	await fs.writeFile(path.join(directory, name), content);
	if (version) {
		await fs.writeFile(path.join(directory, 'version.json'), JSON.stringify(version));
	}
	resetDownloadCache();
}

async function removeBundled() {
	await fs.rm(getBundledDownloadDirectory(), { recursive: true, force: true });
	resetDownloadCache();
}

/** 造一个假的安装包与版本文件 */
async function writeApk(content: Buffer, version?: { version: string; notes: string }) {
	const directory = getDownloadDirectory();
	await fs.mkdir(directory, { recursive: true });
	await fs.writeFile(path.join(directory, 'app.apk'), content);
	if (version) {
		await fs.writeFile(path.join(directory, 'version.json'), JSON.stringify(version));
	}
	resetDownloadCache();
}

/**
 * 写入指定文件名的安装包。
 *
 * `mtime` 用来固定「最新」的判定：文件系统时间精度各平台不同，靠写入顺序不可靠。
 */
async function writeNamedApk(name: string, content: Buffer, mtime?: Date) {
	const directory = getDownloadDirectory();
	await fs.mkdir(directory, { recursive: true });
	const file = path.join(directory, name);
	await fs.writeFile(file, content);
	if (mtime) {
		await fs.utimes(file, mtime, mtime);
	}
	resetDownloadCache();
}

async function removeDownloads() {
	await fs.rm(getDownloadDirectory(), { recursive: true, force: true });
	resetDownloadCache();
}

describe('下载路由匹配', () => {
	it('只认三个固定路径', () => {
		expect(matchDownloadRoute('/download')).toBe('page');
		expect(matchDownloadRoute('/download/')).toBe('page');
		expect(matchDownloadRoute('/download/app.apk')).toBe('apk');
		expect(matchDownloadRoute('/download/version.json')).toBe('version');
	});

	it('其它路径交给后面的中间件', () => {
		expect(matchDownloadRoute('/')).toBeNull();
		expect(matchDownloadRoute('/download/index.html')).toBeNull();
		expect(matchDownloadRoute('/download/../data')).toBeNull();
		expect(matchDownloadRoute('/download/app.apk/extra')).toBeNull();
	});
});

describe('安装包信息', () => {
	it('目录不存在时可用状态为 false', async () => {
		await removeDownloads();
		const info = await readDownloadInfo();
		expect(info.available).toBe(false);
		expect(info.sizeBytes).toBe(0);
		expect(info.version).toBeNull();
	});

	it('读取大小、版本、备注与 SHA-256', async () => {
		await writeApk(Buffer.from('fake-apk-content'), { version: '1.2.0', notes: '修复若干问题' });
		const info = await readDownloadInfo();
		expect(info.available).toBe(true);
		expect(info.sizeBytes).toBe(Buffer.byteLength('fake-apk-content'));
		expect(info.version).toBe('1.2.0');
		expect(info.notes).toBe('修复若干问题');
		expect(info.sha256).toMatch(/^[0-9a-f]{64}$/);
	});

	it('校验和按文件变化更新', async () => {
		await writeApk(Buffer.from('v1'));
		const first = await readDownloadInfo();
		await writeApk(Buffer.from('v2-longer'));
		const second = await readDownloadInfo();
		expect(second.sha256).not.toBe(first.sha256);
		expect(second.sizeBytes).toBeGreaterThan(first.sizeBytes);
	});

	it('版本文件写坏时仍可分发，只是没有版本号', async () => {
		await writeApk(Buffer.from('apk'));
		await fs.writeFile(path.join(getDownloadDirectory(), 'version.json'), '{oops');
		const info = await readDownloadInfo();
		expect(info.available).toBe(true);
		expect(info.version).toBeNull();
	});
});

/**
 * 安装包选择。
 *
 * 构建产物叫 `本地动画.apk`，旧实现固定读 `app.apk`，忘了改名下载页就一直说
 * 「尚未提供安装包」。现在目录里任何 `.apk` 都认，规则见 `resolveApk()`。
 */
describe('安装包选择', () => {
	it('文件名不是 app.apk 也能分发，且按原名返回', async () => {
		await removeDownloads();
		await writeNamedApk('本地动画.apk', Buffer.from('release-apk'));
		const info = await readDownloadInfo();
		expect(info.available).toBe(true);
		expect(info.fileName).toBe('本地动画.apk');
		expect(info.filePath).toBe(path.join(getDownloadDirectory(), '本地动画.apk'));
	});

	it('多个安装包时取修改时间最新的', async () => {
		await removeDownloads();
		await writeNamedApk('旧版.apk', Buffer.from('old'), new Date('2026-01-01T00:00:00Z'));
		await writeNamedApk('新版.apk', Buffer.from('new-content'), new Date('2026-06-01T00:00:00Z'));
		const info = await readDownloadInfo();
		expect(info.fileName).toBe('新版.apk');
		expect(info.sizeBytes).toBe(Buffer.byteLength('new-content'));
	});

	it('明确放了 app.apk 就以它为准', async () => {
		await removeDownloads();
		await writeNamedApk('app.apk', Buffer.from('pinned'), new Date('2026-01-01T00:00:00Z'));
		await writeNamedApk('本地动画.apk', Buffer.from('newer'), new Date('2026-06-01T00:00:00Z'));
		const info = await readDownloadInfo();
		expect(info.fileName).toBe('app.apk');
	});

	it('只认 .apk：其它文件再新也不分发', async () => {
		await removeDownloads();
		await writeNamedApk('安装包.zip', Buffer.from('zip'));
		await writeNamedApk('app.apk.bak', Buffer.from('bak'));
		const info = await readDownloadInfo();
		expect(info.available).toBe(false);
		expect(info.filePath).toBeNull();
	});
});

/**
 * 随包目录兜底。
 *
 * `pnpm build` 会把 APK 放进 `dist/server/download`，安装后就是 `{app}/server/download`。
 * 数据目录优先是为了「扔个新包进去立刻生效」，随包目录保证刚装好的机器下载页不是空的。
 */
describe('随包目录兜底', () => {
	it('数据目录没有包时，用随安装包分发的那一份', async () => {
		await removeDownloads();
		await removeBundled();
		await writeBundledApk('本地动画.apk', Buffer.from('bundled-apk'), { version: '1.0.0', notes: '' });

		const info = await readDownloadInfo();
		expect(info.available).toBe(true);
		expect(info.fileName).toBe('本地动画.apk');
		expect(info.filePath).toBe(path.join(getBundledDownloadDirectory(), '本地动画.apk'));
		expect(info.sourceDirectory).toBe(getBundledDownloadDirectory());
		expect(info.sizeBytes).toBe(Buffer.byteLength('bundled-apk'));
		expect(info.version).toBe('1.0.0');
	});

	it('数据目录放了包就压过随包目录', async () => {
		await removeBundled();
		await removeDownloads();
		await writeBundledApk('随包.apk', Buffer.from('bundled'), { version: '1.0.0', notes: '' });
		await writeNamedApk('手动换的.apk', Buffer.from('manual'));

		const info = await readDownloadInfo();
		expect(info.fileName).toBe('手动换的.apk');
		expect(info.sourceDirectory).toBe(getDownloadDirectory());
		// 数据目录里没有 version.json，就不该拿随包目录的版本来配它
		expect(info.version).toBeNull();
	});

	it('两处都没有时保持不可用', async () => {
		await removeDownloads();
		await removeBundled();
		const info = await readDownloadInfo();
		expect(info.available).toBe(false);
		expect(info.filePath).toBeNull();
		expect(info.sourceDirectory).toBeNull();
	});
});

describe('下载页', () => {
	it('有安装包时给出版本、大小与下载入口', async () => {
		await writeApk(Buffer.alloc(2 * 1024 * 1024, 1), { version: '2.0.0', notes: '首个版本' });
		const html = renderDownloadPage(await readDownloadInfo());
		expect(html).toContain('版本 2.0.0');
		expect(html).toContain('2.0 MB');
		expect(html).toContain('href="/download/app.apk"');
		expect(html).toContain('首个版本');
	});

	it('没有安装包时提示尚未提供，不给下载链接', async () => {
		await removeDownloads();
		const html = renderDownloadPage(await readDownloadInfo());
		expect(html).toContain('尚未提供安装包');
		expect(html).not.toContain('href="/download/app.apk"');
	});

	it('备注里的标签被转义，不当作 HTML 执行', async () => {
		await writeApk(Buffer.from('apk'), { version: '1', notes: '<script>alert(1)</script>' });
		const html = renderDownloadPage(await readDownloadInfo());
		expect(html).not.toContain('<script>alert(1)</script>');
		expect(html).toContain('&lt;script&gt;');
	});
});

describe('下载中间件', () => {
	it('没有安装包时 /download/app.apk 返回 404', async () => {
		await removeDownloads();
		const ctx = createContext('GET', '/download/app.apk');
		await downloadFiles()(ctx as never, vi.fn());
		expect(ctx.status).toBe(404);
	});

	it('有安装包时给出类型、长度与附件名', async () => {
		await writeApk(Buffer.alloc(1024, 1), { version: '1.3.0', notes: '' });
		const ctx = createContext('GET', '/download/app.apk');
		await downloadFiles()(ctx as never, vi.fn());
		expect(ctx.status).toBe(200);
		expect(ctx.type).toBe('application/vnd.android.package-archive');
		expect(ctx.length).toBe(1024);
		// `filename=` 是 ASCII 兜底，真实文件名（可能是中文）放在 `filename*`
		expect(ctx.headers.get('content-disposition')).toContain('anime-video-1.3.0.apk');
		expect(ctx.headers.get('content-disposition')).toContain("filename*=UTF-8''app.apk");
	});

	it('中文文件名的包：附件名按原名给，ASCII 兜底仍在', async () => {
		await removeDownloads();
		await writeNamedApk('本地动画.apk', Buffer.alloc(64, 1));
		const ctx = createContext('GET', '/download/app.apk');
		await downloadFiles()(ctx as never, vi.fn());
		expect(ctx.status).toBe(200);
		const disposition = ctx.headers.get('content-disposition') ?? '';
		expect(disposition).toContain(`filename*=UTF-8''${encodeURIComponent('本地动画.apk')}`);
		expect(disposition).toContain('filename="anime-video-latest.apk"');
	});

	it('非 GET/HEAD 直接 405', async () => {
		const ctx = createContext('POST', '/download/');
		await downloadFiles()(ctx as never, vi.fn());
		expect(ctx.status).toBe(405);
	});

	it('不匹配的路径交给下一个中间件', async () => {
		const next = vi.fn(async () => void 0);
		const ctx = createContext('GET', '/collect');
		await downloadFiles()(ctx as never, next);
		expect(next).toHaveBeenCalledTimes(1);
	});
});

function createContext(method: string, urlPath: string) {
	const headers = new Map<string, string>();
	return {
		method,
		path: urlPath,
		status: 404,
		type: '',
		length: 0,
		body: null as unknown,
		headers,
		set(name: string, value: string) {
			headers.set(name.toLowerCase(), value);
		},
	};
}
