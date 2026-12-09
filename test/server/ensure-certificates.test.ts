import { isUndefined } from '@wang-yige/utils';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureDesktopCertificates } from '~server/cli/ensure-certificates';
import { readCertificateStatus } from '~server/src/cert';
import { getCertificateDirectory } from '~server/src/cert/paths';

const originalDataDirectory = process.env.ANIME_VIDEO_DATA_DIR;
const originalDesktop = process.env.ANIME_VIDEO_DESKTOP;
let dataDirectory = '';

beforeAll(async () => {
	dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-ensure-cert-'));
	process.env.ANIME_VIDEO_DATA_DIR = dataDirectory;
});

afterAll(async () => {
	if (isUndefined(originalDataDirectory)) {
		delete process.env.ANIME_VIDEO_DATA_DIR;
	} else {
		process.env.ANIME_VIDEO_DATA_DIR = originalDataDirectory;
	}
	if (isUndefined(originalDesktop)) {
		delete process.env.ANIME_VIDEO_DESKTOP;
	} else {
		process.env.ANIME_VIDEO_DESKTOP = originalDesktop;
	}
	await fs.rm(dataDirectory, { recursive: true, force: true });
});

describe('安装版启动前补证书', () => {
	it('开发态不碰证书', async () => {
		delete process.env.ANIME_VIDEO_DESKTOP;
		expect(await ensureDesktopCertificates()).toBe(false);
		expect((await readCertificateStatus()).ca.exists).toBe(false);
	});

	it('已有进程在签发时不重复生成', async () => {
		process.env.ANIME_VIDEO_DESKTOP = '1';
		const directory = getCertificateDirectory();
		await fs.mkdir(directory, { recursive: true });
		const lockFile = path.join(directory, '.creating');
		await fs.writeFile(lockFile, '1');

		expect(await ensureDesktopCertificates()).toBe(false);
		expect((await readCertificateStatus()).ready).toBe(false);

		await fs.rm(lockFile, { force: true });
		delete process.env.ANIME_VIDEO_DESKTOP;
	});

	it('安装版首次启动签发，之后再启动不覆盖', async () => {
		process.env.ANIME_VIDEO_DESKTOP = '1';

		expect(await ensureDesktopCertificates()).toBe(true);
		const status = await readCertificateStatus();
		expect(status.ready).toBe(true);
		const before = await fs.stat(status.server.path);

		// 第二次启动：文件已存在就什么都不做，避免把客户端信任过的 CA 换掉
		expect(await ensureDesktopCertificates()).toBe(false);
		const after = await fs.stat(status.server.path);
		expect(after.mtimeMs).toBe(before.mtimeMs);
	});
});
