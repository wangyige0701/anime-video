import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PAIRING_CODE_LENGTH, type PairingScope } from '~shared/pairing';
import { getDataDirectory } from '~server/src/utils/user-data-dir';
import { restrictFileToOwner } from '~server/src/utils/private-file';

/**
 * 配对状态：一次性配对码 + 长期 token。
 *
 * 落在应用数据目录的 `pairing.json`，与 `settings.json` 同目录：
 * 开发态与安装版互不覆盖，删除文件即等于清空所有配对。
 *
 * token 只存 SHA-256，文件被读走也拿不到可用的凭据；校验用 `timingSafeEqual`，
 * 避免按字节比较带来的时序差异。
 */

const FILE_NAME = 'pairing.json';
/** 最近活跃时间的落盘节流：每次请求都写盘没有意义 */
const TOUCH_INTERVAL_MS = 60 * 1000;

interface StoredToken {
	hash: string;
	createdAt: number;
	lastSeenAt: number;
	/**
	 * 该设备的权限。缺省按只读处理：这个字段是后加的，升级前的 `pairing.json` 里没有，
	 * 而那些 token 都是当时「局域网设备只能看」的产物。
	 */
	scope?: PairingScope;
}

interface PairingState {
	code: { value: string; expiresAt: number; scope?: PairingScope } | null;
	tokens: StoredToken[];
}

let state: PairingState | null = null;
// 上次读盘时文件的 mtime：CLI 在另一个进程里改过 pairing.json 时靠它发现
let stateMtimeMs = 0;
// 所有写操作串行：配对与校验可能来自不同请求，避免互相覆盖
let queue: Promise<unknown> = Promise.resolve();

function filePath() {
	return path.join(getDataDirectory(), FILE_NAME);
}

async function fileMtimeMs() {
	try {
		return (await stat(filePath())).mtimeMs;
	} catch {
		return 0;
	}
}

/**
 * 读取配对状态，文件被别的进程改过就重新读。
 *
 * `pair code` 是一条独立命令：它在自己的进程里生成配对码并写盘，而服务进程
 * 早就把配对状态读进内存了。只做一次性缓存的话，用户在终端拿到的码服务端
 * 根本「看不见」，配对必然失败且看不出原因。这里用 mtime 判断是否需要重读：
 * 自己的写入会在 `persist()` 里同步 mtime，不会触发多余的 IO。
 */
async function ensureState(): Promise<PairingState> {
	const mtime = await fileMtimeMs();
	if (state && mtime === stateMtimeMs) {
		return state;
	}
	try {
		const parsed = JSON.parse(await readFile(filePath(), 'utf8')) as Partial<PairingState>;
		state = {
			code: parsed.code && typeof parsed.code.value === 'string' ? parsed.code : null,
			tokens: Array.isArray(parsed.tokens) ? parsed.tokens.filter((token) => typeof token.hash === 'string') : [],
		};
	} catch {
		// 文件不存在或内容损坏都按「没有任何配对」处理，下一次写入会重建它
		state = { code: null, tokens: [] };
	}
	stateMtimeMs = mtime;
	return state;
}

async function persist(current: PairingState) {
	const directory = path.dirname(filePath());
	await mkdir(directory, { recursive: true });
	const temporary = `${filePath()}.tmp`;
	await writeFile(temporary, JSON.stringify(current), { encoding: 'utf8', mode: 0o600 });
	await rename(temporary, filePath());
	// 文件里有当前配对码（明文，有效期 5 分钟）与 token 哈希：Windows 下 rename 出来的
	// 新文件是继承 ACL，同机其它账户可读，必须在落盘后再收紧一次
	await restrictFileToOwner(filePath());
	// 自己的写入同步 mtime，下一次 `ensureState()` 不会把自己刚写的内容再读一遍
	stateMtimeMs = await fileMtimeMs();
}

/** 串行执行，保证并发请求不会把对方刚写入的状态覆盖掉 */
function enqueue<T>(task: () => Promise<T>): Promise<T> {
	const next = queue.then(task, task);
	queue = next.catch(() => void 0);
	return next;
}

function hashToken(token: string) {
	return createHash('sha256').update(token).digest('hex');
}

function randomCode() {
	return String(randomInt(0, 10 ** PAIRING_CODE_LENGTH)).padStart(PAIRING_CODE_LENGTH, '0');
}

/**
 * 取当前配对码；不存在或已过期时生成新的。
 *
 * 权限不同就换码：屏幕上显示的那串数字对应的权限必须唯一，否则「查看配对码」拿到一个
 * 只读码、再用管理码的语义去配对，用户没法从码本身判断自己拿到的是哪一种。
 */
export function getPairingCode(ttlMs: number, scope: PairingScope = 'read') {
	return enqueue(async () => {
		const current = await ensureState();
		const now = Date.now();
		if (current.code && current.code.expiresAt > now && (current.code.scope ?? 'read') === scope) {
			return { ...current.code, scope };
		}
		const value = randomCode();
		current.code = { value, expiresAt: now + ttlMs, scope };
		await persist(current);
		return { ...current.code, scope };
	});
}

/**
 * 强制换一个新码，旧的立即作废。
 *
 * `getPairingCode()` 在有效期内会返回原来那个码——这是「查看配对码」该有的语义。
 * 面板上的「重新生成」要的是相反的结果：不管旧码还剩多久，都换成新的。
 */
export function rotatePairingCode(ttlMs: number, scope: PairingScope = 'read') {
	return enqueue(async () => {
		const current = await ensureState();
		const value = randomCode();
		current.code = { value, expiresAt: Date.now() + ttlMs, scope };
		await persist(current);
		return { ...current.code, scope };
	});
}

/** 校验并消耗配对码：一次性，成功即失效。返回码携带的权限，失败返回 `null` */
export function consumePairingCode(input: string): Promise<PairingScope | null> {
	return enqueue(async () => {
		const current = await ensureState();
		const now = Date.now();
		if (!current.code || current.code.expiresAt <= now || current.code.value !== input.trim()) {
			return null;
		}
		const scope = current.code.scope ?? 'read';
		current.code = null;
		await persist(current);
		return scope;
	});
}

/** 签发长期 token，只在签发时返回明文。权限随码走，调用方不能自行放大 */
export function issueToken(scope: PairingScope = 'read') {
	return enqueue(async () => {
		const current = await ensureState();
		const token = randomBytes(32).toString('base64url');
		const now = Date.now();
		current.tokens = [...current.tokens, { hash: hashToken(token), createdAt: now, lastSeenAt: now, scope }];
		await persist(current);
		return { token, createdAt: now, scope };
	});
}

/** 在已加载的状态里按哈希查找 token，命中则更新活跃时间（节流写盘） */
async function lookupToken(current: PairingState, token: string) {
	if (!token) {
		return null;
	}
	const digest = Buffer.from(hashToken(token), 'hex');
	const matched = current.tokens.find((item) => {
		const stored = Buffer.from(item.hash, 'hex');
		return stored.length === digest.length && timingSafeEqual(stored, digest);
	});
	if (!matched) {
		return null;
	}
	const now = Date.now();
	if (now - matched.lastSeenAt > TOUCH_INTERVAL_MS) {
		matched.lastSeenAt = now;
		await persist(current);
	}
	return matched;
}

/** 校验 token 是否有效 */
export function verifyToken(token: string) {
	return enqueue(async () => {
		const current = await ensureState();
		return Boolean(await lookupToken(current, token));
	});
}

/** 校验 token 并给出权限；无效返回 `null`。缺省权限按只读处理 */
export function verifyTokenScope(token: string): Promise<PairingScope | null> {
	return enqueue(async () => {
		const current = await ensureState();
		const matched = await lookupToken(current, token);
		return matched ? (matched.scope ?? 'read') : null;
	});
}

/** 清空所有 token（配对码一并作废），返回被清除的数量 */
export function revokeTokens() {
	return enqueue(async () => {
		const current = await ensureState();
		const count = current.tokens.length;
		current.tokens = [];
		current.code = null;
		await persist(current);
		return count;
	});
}

export function getPairingSummary() {
	return enqueue(async () => {
		const current = await ensureState();
		const now = Date.now();
		return {
			tokenCount: current.tokens.length,
			// 分权之后需要知道「有几台管理设备」，排查「谁能改数据」时直接看这个数
			adminTokenCount: current.tokens.filter((token) => token.scope === 'admin').length,
			codeExpiresAt: current.code && current.code.expiresAt > now ? current.code.expiresAt : null,
		};
	});
}

/** 仅供测试：丢弃内存缓存，下一次调用重新读盘 */
export function resetPairingStateCache() {
	state = null;
	stateMtimeMs = 0;
	queue = Promise.resolve();
}
