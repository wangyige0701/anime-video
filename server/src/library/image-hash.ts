import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

/**
 * 图片内容哈希（sha256 前 16 位），统一入口。
 *
 * 读文件与算摘要在**独立 worker** 里做：批量迁移与封面下载动辄几十上百张图，
 * 在主线程分块读盘 + `createHash` 会阻塞请求处理。worker 只处理 `.img` 目录相关的
 * 读写请求，不碰库文件、视频或网络。
 *
 * 失败安全：worker 入口找不到（未构建、被裁剪的发布包）、启动失败、运行中退出，
 * 都退回到主线程的同实现——哈希只是命名，不能因为线程不可用就让上传/下载失败。
 * 退回后本进程不再尝试启动 worker，避免每次请求都付一次失败开销。
 */

const HASH_LENGTH = 16;
const CHUNK = 1024 * 1024;

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

/** 开发态源码入口与发布态打包入口的名字 */
const WORKER_ENTRY_NAMES = ['image-worker.mjs', 'image-worker.js'];

/**
 * 从给定目录逐级向上找 worker 入口。
 *
 * **不能按固定相对层级算**：开发态入口就在源码同目录（`.mjs`），发布态由
 * `server/vite.config.ts` 打成 `dist/server/image-worker.js`，而调用这段代码的模块会被
 * 拆进 `dist/server/chunks/**`——chunk 名里带控制器名，中间会多出用 `/` 隔开的目录层，
 * 实测有 `chunks/*.js`、`chunks/<组>/*.js`、`chunks/<组>/<组>/<组>/*.js` 三种层级。
 * 写死 `../..` 只对其中一种成立，其余会静默退回主线程哈希。
 *
 * 一路找到盘根为止：名字足够特殊，命中只会是这一个文件；找不到时也就多几次 `existsSync`，
 * 且每进程只做一次（见 `ensureWorker()` 的 `workerInitialized`）。
 *
 * @param fromDir 起始目录，测试可注入临时目录
 * @returns 命中的入口绝对路径，找不到返回 `null`
 */
export function findImageWorkerEntry(fromDir: string): string | null {
	let current = fromDir;
	while (true) {
		for (const name of WORKER_ENTRY_NAMES) {
			const candidate = path.resolve(current, name);
			if (existsSync(candidate)) {
				return candidate;
			}
		}
		const parent = path.dirname(current);
		if (parent === current) {
			return null;
		}
		current = parent;
	}
}

function resolveWorkerEntry(): string | null {
	return findImageWorkerEntry(moduleDir);
}

interface PendingRequest {
	resolve: (hash: string) => void;
	reject: (error: Error) => void;
}

let worker: Worker | null = null;
/** 是否已经尝试过启动：无论成功失败都只决定一次，避免每次请求都重试 */
let workerInitialized = false;
let workerDisabled = false;
let sequence = 0;
const pending = new Map<number, PendingRequest>();

function failAll(error: Error) {
	for (const request of pending.values()) {
		request.reject(error);
	}
	pending.clear();
}

function disableWorker(reason: Error) {
	workerDisabled = true;
	const current = worker;
	worker = null;
	failAll(reason);
	void current?.terminate().catch(() => void 0);
}

function ensureWorker(): Worker | null {
	if (workerInitialized) {
		return worker;
	}
	workerInitialized = true;
	if (workerDisabled) {
		return null;
	}
	const entry = resolveWorkerEntry();
	if (!entry) {
		worker = null;
		workerDisabled = true;
		return null;
	}
	try {
		const instance = new Worker(entry);
		// 不能让一个只做后台哈希的线程拖住进程退出
		instance.unref();
		instance.on('message', (message: { id?: number; hash?: string; error?: string }) => {
			const id = message?.id;
			if (typeof id !== 'number') {
				return;
			}
			const request = pending.get(id);
			if (!request) {
				return;
			}
			pending.delete(id);
			if (message.error) {
				request.reject(new Error(message.error));
			} else {
				request.resolve(String(message.hash ?? ''));
			}
		});
		instance.on('error', (error) => disableWorker(error instanceof Error ? error : new Error(String(error))));
		instance.on('exit', (code) => {
			// code 0 也可能是被环境提前回收：只要还有请求在等，就必须让它们回落而不是永久挂起
			if (code !== 0 || pending.size > 0) {
				disableWorker(new Error(`图片哈希 worker 退出（code ${code}）`));
			} else {
				// 正常退出且没有等待中的请求：保持「已初始化」，后续请求直接回落主线程
				worker = null;
			}
		});
		worker = instance;
		return instance;
	} catch (error) {
		workerDisabled = true;
		worker = null;
		return null;
	}
}

function request(instance: Worker, message: Record<string, unknown>): Promise<string> {
	const id = ++sequence;
	return new Promise((resolve, reject) => {
		pending.set(id, { resolve, reject });
		try {
			instance.postMessage({ ...message, id });
		} catch (error) {
			pending.delete(id);
			reject(error instanceof Error ? error : new Error(String(error)));
		}
	});
}

/** 主线程回落：与 worker 完全相同的算法 */
export function hashBufferInline(data: Buffer): string {
	return createHash('sha256').update(data).digest('hex').slice(0, HASH_LENGTH);
}

/** 主线程回落：分块读文件，避免一次把大图读进内存 */
export async function hashFileInline(target: string): Promise<string> {
	const handle = await fs.open(target, 'r');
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

/** 哈希内存中的图片（下载回来的封面）；worker 不可用时当场回落 */
export async function hashImageBuffer(data: Buffer): Promise<string> {
	const instance = ensureWorker();
	if (!instance) {
		return hashBufferInline(data);
	}
	try {
		return await request(instance, { kind: 'buffer', data, length: data.length });
	} catch {
		return hashBufferInline(data);
	}
}

/** 哈希磁盘上的图片（上传会话的 `.part`）；worker 不可用时当场回落 */
export async function hashImageFile(target: string): Promise<string> {
	const instance = ensureWorker();
	if (!instance) {
		return hashFileInline(target);
	}
	try {
		return await request(instance, { kind: 'file', path: target });
	} catch {
		return hashFileInline(target);
	}
}
