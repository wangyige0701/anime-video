/**
 * 图片内容哈希 worker。
 *
 * 只服务 `.img` 目录：按文件路径分块读取并计算 sha256 前 16 位，或直接哈希内存里的图片
 * 缓冲区。主线程不参与分块读取与摘要计算；一次请求一个 id，结果按 id 回传。
 *
 * 以纯 ESM 存在（不是 TS）：构建时作为独立入口打包成 `dist/server/image-worker.js`，
 * 开发态由 `server/src/library/image-hash.ts` 直接加载同一份源码。
 */
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { parentPort } from 'node:worker_threads';

const HASH_LENGTH = 16;
const CHUNK = 1024 * 1024;

function digest(parts) {
	const hash = createHash('sha256');
	for (const part of parts) {
		hash.update(part);
	}
	return hash.digest('hex').slice(0, HASH_LENGTH);
}

async function hashFile(target) {
	const handle = await open(target, 'r');
	try {
		const hash = createHash('sha256');
		const buffer = Buffer.alloc(CHUNK);
		while (true) {
			const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
			if (bytesRead === 0) {
				break;
			}
			hash.update(buffer.subarray(0, bytesRead));
		}
		return hash.digest('hex').slice(0, HASH_LENGTH);
	} finally {
		await handle.close();
	}
}

parentPort?.on('message', async (message) => {
	const { id, kind } = message ?? {};
	try {
		let hash;
		if (kind === 'buffer') {
			hash = digest([Buffer.from(message.data)]);
		} else if (kind === 'file') {
			hash = await hashFile(message.path);
		} else {
			throw new Error(`未知的哈希请求：${String(kind)}`);
		}
		parentPort?.postMessage({ id, hash });
	} catch (error) {
		parentPort?.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
	}
});
