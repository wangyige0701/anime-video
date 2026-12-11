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
 *
 * 每条 token 还登记一份设备信息（设备名、平台、来源地址、配对与最近活跃时间），
 * 供设置页列出「谁配过对」并逐个撤销。这些字段只用于展示与排查，不参与鉴权：
 * 换个 IP、改个设备名都不影响 token 是否有效。
 */

const FILE_NAME = 'pairing.json';
/** 最近活跃时间的落盘节流：每次请求都写盘没有意义 */
const TOUCH_INTERVAL_MS = 60 * 1000;
/** 设备名 / 平台描述 / IP 的存储上限：都来自客户端输入，不设上限就是一个可以撑大的写入口 */
const NAME_MAX = 40;
const PLATFORM_MAX = 48;
const IP_MAX = 64;

interface StoredToken {
	/**
	 * 设备记录 id（16 位十六进制），只用于「按设备撤销」。
	 *
	 * 与凭据无关：不能拿 `hash` 当 id，那等于把凭据哈希的一部分暴露给接口。
	 * 老文件没有这个字段，读入后为空串，由 `ensureState()` 补一个并落盘。
	 */
	id: string;
	hash: string;
	createdAt: number;
	lastSeenAt: number;
	/**
	 * 该设备的权限。缺省按只读处理：这个字段是后加的，升级前的 `pairing.json` 里没有，
	 * 而那些 token 都是当时「局域网设备只能看」的产物。
	 */
	scope: PairingScope;
	/** 配对时客户端自报的设备名（机型 / 浏览器），只用于展示，不参与任何判定 */
	name: string;
	/** 系统描述，例如 `Android 15`；与 `name` 分开，是为了列表里能一行说清「什么机器 + 什么系统」 */
	platform: string;
	/** 首次配对的来源地址 */
	createdIp: string;
	/** 最近一次带该 token 的请求来源，随 DHCP 变化，仅供参考 */
	lastIp: string;
}

interface StoredCode {
	value: string;
	expiresAt: number;
}

/** 两个权限各有一个码槽；顺序即「同一个码碰撞时先认哪一个」 */
const CODE_SCOPES = ['read', 'admin'] as const satisfies readonly PairingScope[];

interface PairingState {
	/**
	 * 每个权限一个独立码槽。
	 *
	 * 曾经是单槽：换权限就顶掉上一个码。结果是终端里 `pair code --admin` 拿到的管理码，
	 * 会被「打开设置页」这一个只读码请求静默作废——屏幕上那串数字还在，输入却提示
	 * 「配对码不正确或已过期」，刷新后拿到新码才成功。分槽后两个界面各显示各自的码，
	 * 消耗一个不影响另一个，同时仍满足「一串数字只对应一种权限」。
	 */
	codes: Partial<Record<PairingScope, StoredCode>>;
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

/** 只认「有字符串 value + 数字 expiresAt」的对象，其它一律当没写 */
function readCodeSlot(value: unknown): StoredCode | null {
	if (!value || typeof value !== 'object') {
		return null;
	}
	const slot = value as Partial<StoredCode>;
	if (typeof slot.value !== 'string' || typeof slot.expiresAt !== 'number') {
		return null;
	}
	return { value: slot.value, expiresAt: slot.expiresAt };
}

/**
 * 读入一条设备记录。
 *
 * 老文件只有 `hash` / `createdAt` / `lastSeenAt`：缺的字段一律给空值或默认值，
 * 尤其 `scope` 缺失按只读处理——那个年代的 token 都是「局域网只能看」的产物。
 * 任何字符串都按上限截断，避免历史脏数据（或手工编辑过的文件）撑大内存。
 */
function readToken(value: unknown): StoredToken | null {
	if (!value || typeof value !== 'object') {
		return null;
	}
	const raw = value as Partial<StoredToken>;
	if (typeof raw.hash !== 'string' || !raw.hash) {
		return null;
	}
	const text = (input: unknown, max: number) => (typeof input === 'string' ? input.slice(0, max) : '');
	const createdAt = typeof raw.createdAt === 'number' ? raw.createdAt : Date.now();
	return {
		id: text(raw.id, 32),
		hash: raw.hash,
		createdAt,
		lastSeenAt: typeof raw.lastSeenAt === 'number' ? raw.lastSeenAt : createdAt,
		scope: raw.scope === 'admin' ? 'admin' : 'read',
		name: text(raw.name, NAME_MAX),
		platform: text(raw.platform, PLATFORM_MAX),
		createdIp: text(raw.createdIp, IP_MAX),
		lastIp: text(raw.lastIp, IP_MAX),
	};
}

/**
 * 把磁盘内容规整成当前结构，兼容升级前的单槽格式。
 *
 * 旧文件是 `{ code: { value, expiresAt, scope? }, tokens }`：单槽、权限挂在码自己身上。
 * 读到它就按码自带的 scope 放回对应槽（没有 scope 字段的都是「只读」年代的产物）。
 */
function parseState(parsed: unknown): PairingState {
	const raw = (parsed ?? {}) as { codes?: unknown; code?: unknown; tokens?: unknown };
	const codes: Partial<Record<PairingScope, StoredCode>> = {};
	if (raw.codes && typeof raw.codes === 'object') {
		for (const scope of CODE_SCOPES) {
			const slot = readCodeSlot((raw.codes as Record<string, unknown>)[scope]);
			if (slot) {
				codes[scope] = slot;
			}
		}
	} else {
		const legacy = readCodeSlot(raw.code);
		if (legacy) {
			const scope = (raw.code as { scope?: unknown }).scope === 'admin' ? 'admin' : 'read';
			codes[scope] = legacy;
		}
	}
	const tokens = Array.isArray(raw.tokens)
		? (raw.tokens as unknown[]).map(readToken).filter((token): token is StoredToken => token !== null)
		: [];
	return { codes, tokens };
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
		state = parseState(JSON.parse(await readFile(filePath(), 'utf8')));
	} catch {
		// 文件不存在或内容损坏都按「没有任何配对」处理，下一次写入会重建它
		state = { codes: {}, tokens: [] };
	}
	stateMtimeMs = mtime;
	// 升级前签发的 token 没有 id，不补就没法「按设备撤销」：补一次并落盘，
	// 之后每次读盘都带着它，不会每次请求都重新生成（那会让列表里的 id 一直变）
	if (state.tokens.some((token) => !token.id)) {
		state.tokens = state.tokens.map((token) => (token.id ? token : { ...token, id: randomDeviceId() }));
		await persist(state);
	}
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

/** 设备记录 id：16 位十六进制，与凭据无关，可以出现在接口与日志里 */
function randomDeviceId() {
	return randomBytes(8).toString('hex');
}

/** 去掉控制字符再按上限截断：设备名来自客户端，直接落盘会让列表与日志变得难以阅读 */
function cleanText(value: string | undefined, max: number) {
	if (typeof value !== 'string') {
		return '';
	}
	return value
		.replace(/[\u0000-\u001f\u007f]+/g, ' ')
		.trim()
		.slice(0, max);
}

function randomCode() {
	return String(randomInt(0, 10 ** PAIRING_CODE_LENGTH)).padStart(PAIRING_CODE_LENGTH, '0');
}

/**
 * 生成一个不与**另一个权限**重复的码。
 *
 * 两个槽并存后，理论上可能出现同一个 6 位数字同时代表两种权限（概率百万分之一），
 * 那会破坏「一串数字只对应一种权限」的前提，重掷一次即可。
 */
function freshCode(current: PairingState, scope: PairingScope) {
	const other = scope === 'read' ? 'admin' : 'read';
	let value = randomCode();
	while (current.codes[other]?.value === value) {
		value = randomCode();
	}
	return value;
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
		const existing = current.codes[scope];
		if (existing && existing.expiresAt > now) {
			return { ...existing, scope };
		}
		const value = freshCode(current, scope);
		const expiresAt = now + ttlMs;
		current.codes[scope] = { value, expiresAt };
		await persist(current);
		return { value, expiresAt, scope };
	});
}

/**
 * 换掉**该权限**的码，另一个权限的码不受影响。
 *
 * `getPairingCode()` 在有效期内会返回原来那个码——这是「查看配对码」该有的语义。
 * 面板上的「重新生成」要的是相反的结果：不管旧码还剩多久，都换成新的。
 */
export function rotatePairingCode(ttlMs: number, scope: PairingScope = 'read') {
	return enqueue(async () => {
		const current = await ensureState();
		const value = freshCode(current, scope);
		const expiresAt = Date.now() + ttlMs;
		current.codes[scope] = { value, expiresAt };
		await persist(current);
		return { value, expiresAt, scope };
	});
}

/**
 * 校验并消耗配对码：一次性，成功即失效。返回码携带的权限，失败返回 `null`。
 *
 * 两个槽都试：用户手里拿的是哪张就消耗哪张，另一张保持可用。因此「终端里的管理码」
 * 与「设置页上的只读码」可以同时有效，不会因为先后顺序互相作废。
 */
export function consumePairingCode(input: string): Promise<PairingScope | null> {
	return enqueue(async () => {
		const current = await ensureState();
		const now = Date.now();
		const trimmed = input.trim();
		for (const scope of CODE_SCOPES) {
			const slot = current.codes[scope];
			if (!slot || slot.expiresAt <= now || slot.value !== trimmed) {
				continue;
			}
			delete current.codes[scope];
			await persist(current);
			return scope;
		}
		return null;
	});
}

/** 配对时客户端能提供、且值得记录的信息；都不参与鉴权，只用于在设置页认设备 */
export interface DeviceMeta {
	/** 设备名：手机机型或浏览器名，为空时列表显示「未知设备」 */
	name?: string;
	/** 系统描述，例如 `Android 15` */
	platform?: string;
	/** 配对请求的来源地址 */
	ip?: string;
}

/**
 * 签发长期 token，只在签发时返回明文。权限随码走，调用方不能自行放大。
 *
 * 同时落一条设备记录：时间、来源地址、设备名都在里面，设置页据此列出「谁配过对」。
 */
export function issueToken(scope: PairingScope = 'read', meta: DeviceMeta = {}) {
	return enqueue(async () => {
		const current = await ensureState();
		const token = randomBytes(32).toString('base64url');
		const now = Date.now();
		const ip = cleanText(meta.ip, IP_MAX);
		const record: StoredToken = {
			id: randomDeviceId(),
			hash: hashToken(token),
			createdAt: now,
			lastSeenAt: now,
			scope,
			name: cleanText(meta.name, NAME_MAX),
			platform: cleanText(meta.platform, PLATFORM_MAX),
			createdIp: ip,
			lastIp: ip,
		};
		current.tokens = [...current.tokens, record];
		await persist(current);
		return { token, deviceId: record.id, createdAt: now, scope };
	});
}

/**
 * 在已加载的状态里按哈希查找 token，命中则更新活跃时间与来源地址（都有节流）。
 *
 * `fromIp` 由调用方从 socket 取：手机在局域网里换 IP 很常见，记下来是为了设置页能
 * 显示「最近从哪来过」，不是鉴权依据——换了 IP 照样能用，只看 token。
 */
async function lookupToken(current: PairingState, token: string, fromIp = '') {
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
	const ip = cleanText(fromIp, IP_MAX);
	// IP 变化要立刻落盘（否则列表一直显示第一次的地址），但正常请求按分钟节流
	if ((ip && ip !== matched.lastIp) || now - matched.lastSeenAt > TOUCH_INTERVAL_MS) {
		matched.lastSeenAt = now;
		if (ip) {
			matched.lastIp = ip;
		}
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
export function verifyTokenScope(token: string, fromIp = ''): Promise<PairingScope | null> {
	return enqueue(async () => {
		const current = await ensureState();
		const matched = await lookupToken(current, token, fromIp);
		return matched ? matched.scope : null;
	});
}

/** 一台已配对设备的对外视图：不含 token 哈希，可以安全地回到前端 */
export interface PairingDeviceView {
	id: string;
	/** 设备名，未知时为空串（升级前配对的设备拿不到机型） */
	name: string;
	platform: string;
	scope: PairingScope;
	createdAt: number;
	lastSeenAt: number;
	createdIp: string;
	lastIp: string;
}

/** 列出所有已配对设备，最近配对的排在前面 */
export function listDevices(): Promise<PairingDeviceView[]> {
	return enqueue(async () => {
		const current = await ensureState();
		return current.tokens
			.map((token) => ({
				id: token.id,
				name: token.name,
				platform: token.platform,
				scope: token.scope,
				createdAt: token.createdAt,
				lastSeenAt: token.lastSeenAt,
				createdIp: token.createdIp,
				lastIp: token.lastIp,
			}))
			.sort((left, right) => right.createdAt - left.createdAt);
	});
}

/**
 * 撤销单台设备，返回是否真的删掉了。
 *
 * 只删这一条 token：配对码与其它设备都不受影响（`revokeTokens()` 才是「全部清空」）。
 */
export function revokeDevice(id: string) {
	return enqueue(async () => {
		const current = await ensureState();
		const next = current.tokens.filter((token) => token.id !== id);
		if (next.length === current.tokens.length) {
			return false;
		}
		current.tokens = next;
		await persist(current);
		return true;
	});
}

/** 清空所有 token 与两个权限的配对码，返回被清除的设备数量 */
export function revokeTokens() {
	return enqueue(async () => {
		const current = await ensureState();
		const count = current.tokens.length;
		current.tokens = [];
		current.codes = {};
		await persist(current);
		return count;
	});
}

export function getPairingSummary() {
	return enqueue(async () => {
		const current = await ensureState();
		const now = Date.now();
		const validUntil = (slot: StoredCode | undefined) => (slot && slot.expiresAt > now ? slot.expiresAt : null);
		return {
			tokenCount: current.tokens.length,
			// 分权之后需要知道「有几台管理设备」，排查「谁能改数据」时直接看这个数
			adminTokenCount: current.tokens.filter((token) => token.scope === 'admin').length,
			// 优先报只读码：设置页显示的就是它；没有有效只读码时才退回管理码，
			// 这样 CLI 的 `pair status` 说的是「面板上那个码还能用多久」
			codeExpiresAt: validUntil(current.codes.read) ?? validUntil(current.codes.admin),
		};
	});
}

/** 仅供测试：丢弃内存缓存，下一次调用重新读盘 */
export function resetPairingStateCache() {
	state = null;
	stateMtimeMs = 0;
	queue = Promise.resolve();
}
