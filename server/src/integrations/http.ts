/**
 * 最小 HTTP JSON 客户端：可选代理、超时、429/5xx 退避重试。
 *
 * 为什么不用全局 `fetch`：内置 fetch 不支持按请求指定代理，Node 20 的 undici
 * 需要额外构造 Dispatcher 并处理连接池生命周期。这里只有「GET/POST 一个 JSON」的需求，
 * 直接用 http/https 加几十行 CONNECT 隧道，既零依赖也不会影响进程内其它 HTTP 使用。
 *
 * 隧道只用于 https；http 目标直接连，因为明文代理本来就可以用绝对 URL 转发，
 * 而 Bangumi 与 OpenAI 兼容接口都是 https，实际只有隧道这一条路径会被走到。
 *
 * **User-Agent 在这里统一注入**：所有出网请求（JSON / 文本 / 二进制）默认带
 * `APP_USER_AGENT`（`~shared/user-agent`），调用方要覆盖就传 `headers['User-Agent']`
 * （大小写不敏感）。集成模块不该各自拼 UA 字面量——一处漏写就会有站点开始拦请求。
 */
import { isUndefined } from '@wang-yige/utils';
import http from 'node:http';
import https from 'node:https';
import { Status } from '~shared/http-status';
import { CONCURRENCY_MAX } from '~shared/settings-limits';
import { APP_USER_AGENT } from '~shared/user-agent';
import { ApiError } from '~server/src/error';

export interface JsonRequestOptions {
	method?: 'GET' | 'POST';
	body?: unknown;
	/**
	 * 原样发送的请求体。
	 *
	 * 给了它就跳过 `JSON.stringify`、也不默认带 `application/json`：
	 * qBittorrent 只收表单（`urls=…&savepath=…`），aria2 的 JSON-RPC 要自己拼 id。
	 * 两者都能用 `body` 表达，但都会被序列化成 JSON，反而不对。
	 */
	rawBody?: string;
	headers?: Record<string, string>;
	timeout?: number;
	/** http://host:port 形式的代理地址；空串表示直连 */
	proxy?: string;
}

export interface JsonResponse<T> {
	status: number;
	headers: http.IncomingHttpHeaders;
	raw: string;
	data: T | undefined;
}

export interface BinaryRequestOptions {
	headers?: Record<string, string>;
	timeout?: number;
	/** http://host:port 形式的代理地址；空串表示直连 */
	proxy?: string;
	/** 体积上限；超过直接中止并抛错，避免把大文件读进内存 */
	maxBytes: number;
}

export interface BinaryResponse {
	status: number;
	headers: http.IncomingHttpHeaders;
	body: Buffer;
}

/**
 * 复用的连接池。
 *
 * 即使请求是串行的，复用也省掉了每次 DNS + TCP + TLS 握手——对 `api.bgm.tv` 这类
 * 跨洋地址，握手能占掉单次耗时的相当一部分。上限与设置里的并发上界（16）对齐，
 * 超出时 Node 自动排队，不会丢请求；空闲连接会被 unref，不阻止进程退出。
 *
 * 走代理时不复用：每条隧道是 `openTunnel()` 单独 CONNECT 出来的 socket，与目标主机的
 * 生命周期绑定，交给默认行为更简单。
 */
const AGENT_OPTIONS = {
	keepAlive: true,
	keepAliveMsecs: 10000,
	// 与设置里的并发上界一致：并发调到上限时每个请求仍能拿到独立连接
	maxSockets: CONCURRENCY_MAX,
	maxFreeSockets: 8,
};
const httpAgent = new http.Agent(AGENT_OPTIONS);
const httpsAgent = new https.Agent(AGENT_OPTIONS);

function openTunnel(proxy: string, target: URL) {
	const proxyUrl = new URL(proxy);
	return new Promise<import('node:net').Socket>((resolve, reject) => {
		const request = http.request({
			host: proxyUrl.hostname,
			port: proxyUrl.port || 80,
			method: 'CONNECT',
			path: `${target.hostname}:${target.port || 443}`,
			headers: { Host: `${target.hostname}:${target.port || 443}` },
			// 代理本身不走二次代理；隧道与目标主机绑定，不复用
			agent: false,
		});
		request.once('connect', (response, socket) => {
			if (response.statusCode !== 200) {
				socket.destroy();
				reject(new Error(`代理 CONNECT 失败：${response.statusCode}`));
				return;
			}
			resolve(socket);
		});
		request.once('error', reject);
		request.end();
	});
}

/**
 * 发起一次 JSON 请求。
 *
 * 不在此层判断业务状态码：调用方需要区分 404（资源不存在）、429（限流）与网络失败，
 * 统一抛错会丢掉这些信息。超时与连接错误仍然直接 reject，因为重试由 `requestJsonWithRetry` 负责。
 */
/**
 * 测试进程的出网闸门。
 *
 * 测试里唯一的出网路径就是这里。设了 `ANIME_VIDEO_TEST_NO_NETWORK=1` 就拒绝所有非回环
 * 请求：写用例时忘了注入假上游，会立刻拿到一条明确的错误，而不是真的去消耗 Bangumi
 * 配额或模型 token。回环仍然放行——用例可以在本地起假服务。
 */
function assertNetworkAllowed(target: URL) {
	if (process.env.ANIME_VIDEO_TEST_NO_NETWORK !== '1') {
		return;
	}
	const host = target.hostname;
	if (host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]') {
		return;
	}
	throw new Error(`测试进程禁止访问外网：${target.origin}（请注入假上游，或 mock requestJsonWithRetry）`);
}

/**
 * 合并请求头：`extra` 覆盖 `base` 里的同名头，**大小写不敏感**。
 *
 * HTTP 头名不区分大小写，但对象键区分：调用方写 `user-agent` 而基头是 `User-Agent` 时，
 * 直接展开会发出两个同名头，Node 只保留第一个，覆盖静默失效，排查起来毫无线索。
 * 合并按小写键索引，输出保留「最后写入者」的拼写。
 */
function mergeHeaders(
	base: Record<string, string | number>,
	extra?: Record<string, string>,
): Record<string, string | number> {
	if (!extra) {
		return base;
	}
	const merged = new Map<string, { key: string; value: string | number }>();
	for (const [key, value] of Object.entries(base)) {
		merged.set(key.toLowerCase(), { key, value });
	}
	for (const [key, value] of Object.entries(extra)) {
		merged.set(key.toLowerCase(), { key, value });
	}
	return Object.fromEntries([...merged.values()].map(({ key, value }) => [key, value]));
}

export async function requestJson<T>(url: string, options: JsonRequestOptions = {}): Promise<JsonResponse<T>> {
	const target = new URL(url);
	assertNetworkAllowed(target);
	const isHttps = target.protocol === 'https:';
	const payload = options.rawBody ?? (isUndefined(options.body) ? void 0 : JSON.stringify(options.body));
	const headers = mergeHeaders(
		{
			// `host` 而不是 `hostname`：非默认端口必须带在 Host 里，否则虚拟主机路由会把它
			// 判给另一个站点（自建的 Bangumi 服务常跑在 8080 之类）。默认端口时两者相同
			Host: target.host,
			Accept: 'application/json',
			'User-Agent': APP_USER_AGENT,
			...(payload
				? {
						'Content-Length': Buffer.byteLength(payload),
						// 原样体由调用方声明类型（表单 / JSON-RPC），这里不替它猜
						...(options.rawBody ? {} : { 'Content-Type': 'application/json' }),
					}
				: {}),
		},
		options.headers,
	);
	const timeout = options.timeout ?? 15000;
	const socket = options.proxy && isHttps ? await openTunnel(options.proxy, target) : void 0;

	return await new Promise<JsonResponse<T>>((resolve, reject) => {
		const transport = isHttps ? https : http;
		const request = transport.request(
			{
				host: target.hostname,
				port: target.port || (isHttps ? 443 : 80),
				path: `${target.pathname}${target.search}`,
				method: options.method ?? 'GET',
				headers,
				timeout,
				// 有隧道 socket 时必须关掉 agent，否则它会另建连接把隧道晾在一边
				agent: socket ? false : isHttps ? httpsAgent : httpAgent,
				...(socket ? { socket, servername: target.hostname } : {}),
			},
			(response) => {
				let raw = '';
				response.setEncoding('utf8');
				response.on('data', (chunk) => {
					raw += chunk;
				});
				response.on('end', () => {
					let data: T | undefined;
					try {
						data = raw ? (JSON.parse(raw) as T) : void 0;
					} catch {
						data = void 0;
					}
					resolve({ status: response.statusCode ?? 0, headers: response.headers, raw, data });
				});
			},
		);
		request.on('timeout', () => {
			request.destroy(new Error(`请求超时（${timeout}ms）`));
		});
		request.on('error', reject);
		if (payload) {
			request.write(payload);
		}
		request.end();
	});
}

/**
 * 发起一次二进制请求（图片等）。
 *
 * 与 JSON 版本共用隧道与连接池，但**不跟随重定向**：图片只允许来自白名单域名，
 * 每一跳都要复检，所以跳转判断留给调用方（见 `bangumi/images.ts`）。
 * 体积上限在收流过程中就生效：超过即销毁请求，不把整个文件读进内存再判断。
 */
export async function requestBinary(url: string, options: BinaryRequestOptions): Promise<BinaryResponse> {
	const target = new URL(url);
	assertNetworkAllowed(target);
	const isHttps = target.protocol === 'https:';
	const headers = mergeHeaders(
		{
			Host: target.host,
			Accept: 'image/*,*/*',
			'User-Agent': APP_USER_AGENT,
		},
		options.headers,
	);
	const timeout = options.timeout ?? 15000;
	const socket = options.proxy && isHttps ? await openTunnel(options.proxy, target) : void 0;

	return await new Promise<BinaryResponse>((resolve, reject) => {
		const transport = isHttps ? https : http;
		const request = transport.request(
			{
				host: target.hostname,
				port: target.port || (isHttps ? 443 : 80),
				path: `${target.pathname}${target.search}`,
				method: 'GET',
				headers,
				timeout,
				agent: socket ? false : isHttps ? httpsAgent : httpAgent,
				...(socket ? { socket, servername: target.hostname } : {}),
			},
			(response) => {
				const status = response.statusCode ?? 0;
				// 跳转与错误页没有正文意义，读完头就要把连接收掉
				if (status < 200 || status >= 300) {
					response.resume();
					resolve({ status, headers: response.headers, body: Buffer.alloc(0) });
					return;
				}
				const declared = Number(response.headers['content-length']);
				if (Number.isFinite(declared) && declared > options.maxBytes) {
					request.destroy(new Error(`文件超过 ${options.maxBytes} 字节上限`));
					return;
				}
				const chunks: Buffer[] = [];
				let received = 0;
				response.on('data', (chunk: Buffer) => {
					received += chunk.length;
					if (received > options.maxBytes) {
						request.destroy(new Error(`文件超过 ${options.maxBytes} 字节上限`));
						return;
					}
					chunks.push(chunk);
				});
				response.on('end', () => {
					resolve({ status, headers: response.headers, body: Buffer.concat(chunks) });
				});
			},
		);
		request.on('timeout', () => {
			request.destroy(new Error(`请求超时（${timeout}ms）`));
		});
		request.on('error', reject);
		request.end();
	});
}

/**
 * 发起一次文本请求（RSS / HTML）。
 *
 * 与二进制版本共用同一套隧道、体积上限与超时；差别只是按 UTF-8 解码并去掉 BOM。
 * 蜜柑的 RSS 是 `application/xml; charset=utf-8`，条目页是 `text/html`，两者都用它。
 */
export async function requestText(url: string, options: BinaryRequestOptions): Promise<TextResponse> {
	const response = await requestBinary(url, {
		...options,
		headers: {
			Accept: 'application/rss+xml, application/xml;q=0.9, text/html;q=0.8, */*;q=0.5',
			...options.headers,
		},
	});
	return {
		status: response.status,
		headers: response.headers,
		text: decodeUtf8(response.body),
	};
}

export interface TextResponse {
	status: number;
	headers: http.IncomingHttpHeaders;
	text: string;
}

function decodeUtf8(body: Buffer) {
	const text = body.toString('utf8');
	return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * 带退避的文本请求。
 *
 * 与 JSON 版本同一套重试语义，重试上限按设计取 2 次（抓页面比查 API 更容易被限流，
 * 但连续三次失败基本可以认定上游不可用，继续等只会拖慢交互）。
 */
export async function requestTextWithRetry(
	url: string,
	options: BinaryRequestOptions,
	attempt = 0,
): Promise<TextResponse> {
	let response: TextResponse;
	try {
		response = await requestText(url, options);
	} catch (error) {
		throw toUpstreamError(url, error);
	}
	if (!isRetryable(response.status) || attempt >= 2) {
		return response;
	}
	const retryAfter = Number(response.headers['retry-after']);
	const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 800 * (attempt + 1);
	await new Promise((resolve) => setTimeout(resolve, delay));
	return await requestTextWithRetry(url, options, attempt + 1);
}

/** 仅对这些状态重试：限流与服务端抖动是可恢复的，4xx 重试没有意义 */
function isRetryable(status: number) {
	return status === 429 || (status >= 500 && status < 600);
}

/**
 * 把网络层异常转成接口层能直接用的错误。
 *
 * 超时、代理不可用、DNS 失败都发生在拿到响应之前。如果原样抛出，Koa 会把它当成未捕获异常
 * 返回 500 且没有 message，前端只能看到「请求失败」；调用方也无法区分「上游超时」与「自己的 bug」。
 */
function toUpstreamError(url: string, error: unknown) {
	const host = new URL(url).host;
	const reason = error instanceof Error ? error.message : String(error);
	const timeout = /超时|timeout/i.test(reason);
	const message = timeout ? `${host} 请求超时` : `无法访问 ${host}：${reason}`;
	return new ApiError(timeout ? Status.GatewayTimeout : Status.BadGateway, message, message);
}

/**
 * 带退避的 JSON 请求。
 *
 * 优先使用 `Retry-After`，其次按次数线性退避。Bangumi 对高频请求会返回 429，
 * 一次同步最多触发几次重试，这里把上限设为 3 次，避免接口长时间挂起。
 */
export async function requestJsonWithRetry<T>(
	url: string,
	options: JsonRequestOptions = {},
	attempt = 0,
): Promise<JsonResponse<T>> {
	let response: JsonResponse<T>;
	try {
		response = await requestJson<T>(url, options);
	} catch (error) {
		throw toUpstreamError(url, error);
	}
	if (!isRetryable(response.status) || attempt >= 3) {
		return response;
	}
	const retryAfter = Number(response.headers['retry-after']);
	const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 800 * (attempt + 1);
	await new Promise((resolve) => setTimeout(resolve, delay));
	return await requestJsonWithRetry<T>(url, options, attempt + 1);
}
