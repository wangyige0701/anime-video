import { isUndefined } from '@wang-yige/utils';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	CertificateError,
	createCertificates,
	getServerCertificateFingerprint,
	loadServerCredentials,
	readCertificateStatus,
} from '~server/src/cert';
import { getLocalHosts } from '~server/src/cert/authority';

const originalDataDirectory = process.env.ANIME_VIDEO_DATA_DIR;
let dataDirectory = '';

beforeAll(async () => {
	dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-cert-'));
	process.env.ANIME_VIDEO_DATA_DIR = dataDirectory;
});

afterAll(async () => {
	if (isUndefined(originalDataDirectory)) {
		delete process.env.ANIME_VIDEO_DATA_DIR;
	} else {
		process.env.ANIME_VIDEO_DATA_DIR = originalDataDirectory;
	}
	await fs.rm(dataDirectory, { recursive: true, force: true });
});

describe('证书管理', () => {
	it('缺失时状态未就绪并给出可执行提示', async () => {
		const status = await readCertificateStatus();
		expect(status.ready).toBe(false);
		expect(status.ca.exists).toBe(false);
		expect(status.problems.some((problem) => problem.includes('cert create'))).toBe(true);
	});

	it('缺失时读取 HTTPS 凭据直接报错', async () => {
		await expect(loadServerCredentials()).rejects.toBeInstanceOf(CertificateError);
	});

	it('缺失时给出的命令随运行身份变化', async () => {
		// 开发态：源码目录里有 pnpm
		await expect(loadServerCredentials()).rejects.toThrow(/pnpm server cli cert create/);

		// 安装态没有 pnpm，也没有源码，必须给能直接粘贴的 node.exe + cli.js
		process.env.ANIME_VIDEO_DESKTOP = '1';
		try {
			await expect(loadServerCredentials()).rejects.toThrow(/runtime.*node\.exe/);
			await expect(loadServerCredentials()).rejects.toThrow(/cert install/);
		} finally {
			delete process.env.ANIME_VIDEO_DESKTOP;
		}
	});

	it('首次签发后状态就绪，SAN 覆盖本机全部地址', async () => {
		const result = await createCertificates();
		expect(result.createdAuthority).toBe(true);
		expect(result.replacedAuthority).toBe(false);
		expect(result.status.ready).toBe(true);
		expect(result.status.server.hosts).toEqual(getLocalHosts());
		expect(result.status.needsRenew).toBe(false);
		// 证书写入后隐私文件应存在，后续 HTTPS 才能读到
		await expect(fs.stat(path.join(dataDirectory, 'certs', 'server.key'))).resolves.toBeTruthy();
	});

	it('重复创建时报错，避免覆盖已信任的那套', async () => {
		await expect(createCertificates()).rejects.toBeInstanceOf(CertificateError);
	});

	it('重签只更换服务器证书，CA 指纹保持不变', async () => {
		const before = await readCertificateStatus();
		const result = await createCertificates({ force: true });
		expect(result.replacedAuthority).toBe(false);
		expect(result.status.ca.thumbprint).toBe(before.ca.thumbprint);
		expect(result.status.server.thumbprint).not.toBe(before.server.thumbprint);
	});

	it('重建 CA 时标记为已替换，提示客户端需要重新导入', async () => {
		const before = await readCertificateStatus();
		const result = await createCertificates({ newCa: true });
		expect(result.replacedAuthority).toBe(true);
		expect(result.status.ca.thumbprint).not.toBe(before.ca.thumbprint);
	});

	it('凭据可用于 TLS', async () => {
		const credentials = await loadServerCredentials();
		expect(credentials.key).toContain('-----BEGIN PRIVATE KEY-----');
		expect(credentials.cert).toContain('-----BEGIN CERTIFICATE-----');
	});

	it('服务器证书指纹是 SHA-256，供发现广播与客户端固定身份', async () => {
		const fingerprint = await getServerCertificateFingerprint();
		expect(fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
	});

	it('本机地址至少包含回环与 localhost', () => {
		const hosts = getLocalHosts();
		expect(hosts).toEqual(expect.arrayContaining(['localhost', '127.0.0.1', '::1']));
	});
});
