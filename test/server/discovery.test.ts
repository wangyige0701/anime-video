import { isUndefined } from '@wang-yige/utils';
import dgram from 'node:dgram';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DISCOVERY_PROBE } from '~shared/pairing';
import { createDiscoveryService, type DiscoveryService } from '~server/src/discovery/service';
import { isDiscoveryProbe } from '~server/src/discovery/protocol';

const originalDataDirectory = process.env.ANIME_VIDEO_DATA_DIR;
let dataDirectory = '';
let service: DiscoveryService | null = null;
let port = 0;

beforeAll(async () => {
	dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-discovery-'));
	process.env.ANIME_VIDEO_DATA_DIR = dataDirectory;
	service = createDiscoveryService({ port: 0, pairRequired: true });
	port = await service.start();
});

afterAll(async () => {
	await service?.stop();
	if (isUndefined(originalDataDirectory)) {
		delete process.env.ANIME_VIDEO_DATA_DIR;
	} else {
		process.env.ANIME_VIDEO_DATA_DIR = originalDataDirectory;
	}
	await fs.rm(dataDirectory, { recursive: true, force: true });
});

describe('探测包', () => {
	it('只接受固定内容', () => {
		expect(isDiscoveryProbe(Buffer.from(DISCOVERY_PROBE))).toBe(true);
		expect(isDiscoveryProbe(Buffer.from(`${DISCOVERY_PROBE}\n`))).toBe(true);
		expect(isDiscoveryProbe(Buffer.from('ANIME_VIDEO_DISCOVER'))).toBe(false);
		expect(isDiscoveryProbe(Buffer.from('{}'))).toBe(false);
	});
});

describe('发现服务', () => {
	it('收到探测包后单播回应答，内容能定位服务', async () => {
		const reply = await probe(DISCOVERY_PROBE);
		const announcement = JSON.parse(reply);
		expect(announcement.service).toBe('anime-video');
		expect(announcement.webPort).toBe(__APP_CONFIG__.web.port);
		expect(announcement.apiPort).toBe(__APP_CONFIG__.server.port);
		expect(announcement.pairRequired).toBe(true);
		// 测试目录里没有证书，指纹应为 null 而不是抛错
		expect(announcement.fingerprint).toBeNull();
	});

	it('内容不匹配时保持沉默', async () => {
		await expect(probe('HELLO')).rejects.toThrow('timeout');
	});

	it('同一来源的连续探测做限流，不做反射放大器', async () => {
		// 独立的实例：限流状态按 socket 保存，避免和上面的用例互相影响
		const limited = createDiscoveryService({ port: 0, replyIntervalMs: 30_000 });
		const limitedPort = await limited.start();
		try {
			await probe(DISCOVERY_PROBE, limitedPort);
			await expect(probe(DISCOVERY_PROBE, limitedPort)).rejects.toThrow('timeout');
		} finally {
			await limited.stop();
		}
	});
});

/** 发一个探测包，等单播回应；超时按失败处理 */
function probe(payload: string, targetPort = port) {
	return new Promise<string>((resolve, reject) => {
		const socket = dgram.createSocket('udp4');
		const timer = setTimeout(() => {
			socket.close();
			reject(new Error('timeout'));
		}, 500);
		socket.once('message', (message) => {
			clearTimeout(timer);
			socket.close();
			resolve(message.toString('utf8'));
		});
		socket.once('error', (error) => {
			clearTimeout(timer);
			socket.close();
			reject(error);
		});
		socket.bind(0, '127.0.0.1', () => {
			socket.send(Buffer.from(payload), targetPort, '127.0.0.1');
		});
	});
}
