/**
 * qBittorrent Web API 适配器（v2，qB 4.1+）。
 *
 * 三次调用完成全部工作：`auth/login` 拿 SID → `torrents/add` 交磁力 →
 * `torrents/info?hashes=` 问进度。任务标识直接用 infohash：qB 本来就以 hash 索引，
 * 加完种不需要再「反查刚加的是哪个」。
 *
 * 两个容易踩的点：
 *
 * 1. **`savepath` 只有在 `autoTMM=false` 时才生效**。默认开启自动管理模式时 qB 会
 *    按分类规则改写到自己的目录，我们就找不回文件了。
 * 2. **登录失败是 HTTP 200 + 文本 `Fails.`**，不是 401。按状态码判断会把密码错误
 *    当成成功。
 */
import { Status } from '~shared/http-status';
import { ApiError } from '~server/src/error';
import { requestJson } from '~server/src/integrations/http';
import { infohashOf } from './magnet';
import type { DownloadEngine, DownloadEngineAddInput, DownloadEngineTaskStatus } from './types';

const REQUEST_TIMEOUT_MS = 15000;
/** 会话沿用 qB 自己的过期时间（默认 3600s），本地留短一点，过期就重新登录 */
const SESSION_TTL_MS = 30 * 60 * 1000;

interface Session {
	sid: string;
	at: number;
}

/** 按「地址 + 用户名」缓存 SID：同一台 qB 换个账号是另一个会话 */
const sessions = new Map<string, Session>();

export function resetQbittorrentSessions() {
	sessions.clear();
}

export interface QbittorrentOptions {
	url: string;
	username: string;
	password: string;
}

export function createQbittorrentEngine(options: QbittorrentOptions): DownloadEngine {
	const base = options.url.replace(/\/+$/, '');
	const sessionKey = `${base}|${options.username}`;

	async function call(
		path: string,
		init: { method?: 'GET' | 'POST'; form?: Record<string, string>; cookie?: string } = {},
	) {
		const form = init.form ? new URLSearchParams(init.form).toString() : undefined;
		const headers: Record<string, string> = {};
		if (init.cookie) {
			headers.Cookie = `SID=${init.cookie}`;
		}
		if (form) {
			// 必须显式声明：`rawBody` 不替调用方猜类型，而 qB 只按表单解析这几个接口
			headers['Content-Type'] = 'application/x-www-form-urlencoded';
		}
		return await requestJson<unknown>(`${base}${path}`, {
			method: init.method ?? 'GET',
			rawBody: form,
			headers,
			timeout: REQUEST_TIMEOUT_MS,
			// 下载器与蜜柑的出网路径无关，不走任何代理
			proxy: '',
		});
	}

	/** 登录并返回 SID；`force` 用于「会话失效后重登一次」 */
	async function login(force = false): Promise<string> {
		const cached = sessions.get(sessionKey);
		if (!force && cached && Date.now() - cached.at < SESSION_TTL_MS) {
			return cached.sid;
		}
		let response: Awaited<ReturnType<typeof call>>;
		try {
			response = await call('/api/v2/auth/login', {
				method: 'POST',
				form: { username: options.username, password: options.password },
			});
		} catch (error) {
			throw engineError(`无法连接下载器：${error instanceof Error ? error.message : String(error)}`);
		}
		// 密码错误时 qB 返回 `Ok.` 之外的文本；被封 IP 才给 403
		if (response.raw.trim() !== 'Ok.') {
			throw engineError('下载器登录失败：请检查用户名与密码（qBittorrent 拒绝了这个组合）');
		}
		const raw = response.headers['set-cookie'] ?? [];
		const sid = raw.map((item) => /^SID=([^;]+)/.exec(item)?.[1]).find(Boolean);
		if (!sid) {
			throw engineError('下载器登录成功但未返回 SID：请确认这是 qBittorrent 的 Web 界面地址');
		}
		sessions.set(sessionKey, { sid, at: Date.now() });
		return sid;
	}

	/** 带会话的调用：SID 失效（qB 重启/过期）时重登一次再试 */
	async function callWithSession(
		path: string,
		init: { method?: 'GET' | 'POST'; form?: Record<string, string> } = {},
	) {
		const sid = await login();
		return await call(path, { ...init, cookie: sid });
	}

	return {
		kind: 'qbittorrent',

		async add(input: DownloadEngineAddInput) {
			const hash = infohashOf(input.magnet);
			if (!hash) {
				throw engineError('磁力链接里没有合法的 infohash，无法交给下载器');
			}
			const response = await callWithSession('/api/v2/torrents/add', {
				method: 'POST',
				form: {
					urls: input.magnet,
					savepath: input.savePath,
					// 必须关掉自动管理，否则 qB 会按分类把文件挪到它自己的目录
					autoTMM: 'false',
					paused: 'false',
				},
			});
			// 已存在、磁力无效时 qB 也回 `Fails.`
			if (response.raw.trim() !== 'Ok.') {
				throw engineError('下载器拒绝了这个磁力：可能已经在任务列表里，或链接已失效');
			}
			return { taskId: hash };
		},

		async status(taskId: string): Promise<DownloadEngineTaskStatus> {
			const response = await callWithSession(`/api/v2/torrents/info?hashes=${encodeURIComponent(taskId)}`);
			const list = Array.isArray(response.data) ? (response.data as QbTorrentInfo[]) : [];
			const torrent = list[0];
			// 空数组 = 用户从 qB 界面删掉了这个任务；如实报错，不假装还在下
			if (!torrent) {
				return { state: 'error', progress: 0, message: '任务已不在下载器中（可能被手动删除）' };
			}
			const progress = typeof torrent.progress === 'number' ? clamp01(torrent.progress) : 0;
			if (ERROR_STATES.has(torrent.state)) {
				return { state: 'error', progress, message: `下载器报告异常（${torrent.state}）` };
			}
			return {
				state: progress >= 0.999 ? 'completed' : 'downloading',
				progress,
				...(torrent.save_path ? { savePath: torrent.save_path } : {}),
			};
		},

		async remove(taskId: string) {
			// 只删任务、不删文件：文件由落位流程负责，取消时不该顺手删别人的数据
			await callWithSession('/api/v2/torrents/delete', {
				method: 'POST',
				form: { hashes: taskId, deleteFiles: 'false' },
			});
		},

		async probe() {
			const response = await callWithSession('/api/v2/app/webapiVersion');
			if (response.status !== 200) {
				throw engineError(`下载器返回异常状态（HTTP ${response.status}）`);
			}
			return `qBittorrent Web API ${response.raw.trim() || '(未知版本)'} 可用`;
		},
	};
}

interface QbTorrentInfo {
	state: string;
	progress: number;
	save_path?: string;
}

/** qB 的错误态；`unknown` 是「种子还在但 qB 自己也不认识了」，与 error 同等对待 */
const ERROR_STATES = new Set(['error', 'missingFiles', 'unknown']);

function clamp01(value: number) {
	return Math.min(1, Math.max(0, value));
}

function engineError(message: string) {
	return new ApiError(Status.BadGateway, message, message);
}
