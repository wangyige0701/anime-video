import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getDownloadDirectory, readDownloadInfo, resetDownloadCache } from '~server/src/download/info';
import { renderDownloadPage } from '~server/src/download/page';
import { downloadFiles, matchDownloadRoute } from '~server/src/download/route';

const originalDataDirectory = process.env.ANIME_VIDEO_DATA_DIR;
let dataDirectory = '';

beforeAll(async () => {
	dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-download-'));
	process.env.ANIME_VIDEO_DATA_DIR = dataDirectory;
});

afterAll(async () => {
	if (originalDataDirectory === undefined) {
		delete process.env.ANIME_VIDEO_DATA_DIR;
	} else {
		process.env.ANIME_VIDEO_DATA_DIR = originalDataDirectory;
	}
	await fs.rm(dataDirectory, { recursive: true, force: true });
});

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
		expect(ctx.headers.get('content-disposition')).toContain('anime-video-1.3.0.apk');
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
