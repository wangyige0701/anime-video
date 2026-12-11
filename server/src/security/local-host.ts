import type { Context } from 'koa';
import { hostname as machineName, networkInterfaces } from 'node:os';

/**
 * 本机可达主机名的白名单。
 *
 * 存在的理由是防 DNS rebinding：攻击者把自己的域名短 TTL 解析到 `127.0.0.1` 后，
 * 浏览器发来的请求**源地址就是回环**，`isLoopbackRequest()` 与 `isLocalRequest()`
 * 都会放行；而 `Origin` 与 `Host` 都是攻击者的域名，`isAllowedSource()` 里
 * 「origin.hostname === host.hostname」同样成立。也就是说，只看源地址与来源，
 * 三层防护会被一个域名同时绕过。
 *
 * `Host` 头由浏览器按请求 URL 填写，脚本改不了——`fetch('http://evil.com:47824/…')`
 * 的 Host 必然是 `evil.com`。因此校验 Host 是唯一能识破 rebinding 的地方：真实
 * 用户从 `localhost` 或局域网 IP 打开页面，Host 一定落在本机自己的名字里。
 */

/**
 * Android 模拟器把宿主回环映射成这个地址（AVD 的 `10.0.2.2`），从模拟器里打开页面时
 * Host 就是它，宿主的网卡列表里当然没有。
 *
 * 放行它不会削弱上面的防护：rebinding 攻击的 Host 永远是攻击者域名，不可能是这个 IP。
 */
const EMULATOR_HOST_ALIASES = ['10.0.2.2'];

/** 网卡与计算机名会随网络切换变化，缓存一小段，避免每个请求都枚举一次网卡 */
const CACHE_TTL = 10 * 1000;

let cache: { names: Set<string>; at: number } | null = null;

/**
 * 本机全部可用的主机名：回环、网卡地址、计算机名、模拟器别名。
 *
 * 只装「本机自己的名字」：局域网里用 IP、`localhost`、计算机名都能过，而
 * `http://nas.lan:47823` 这种自己起名的域名会被 403（除非开启 `trustProxy` 并把它
 * 写进 `allowedProxyHosts`）。
 */
export function localHostnames() {
	if (cache && Date.now() - cache.at < CACHE_TTL) {
		return cache.names;
	}
	const names = new Set<string>(['localhost', '127.0.0.1', '::1', ...EMULATOR_HOST_ALIASES]);
	for (const entries of Object.values(networkInterfaces())) {
		for (const entry of entries ?? []) {
			names.add(entry.address.toLowerCase());
		}
	}
	// 用计算机名访问（`http://my-pc:47823`）也是正常用法；Windows 上返回大写，统一小写比较
	const name = machineName();
	if (name) {
		names.add(name.toLowerCase());
	}
	cache = { names, at: Date.now() };
	return names;
}

/**
 * 反向代理是否开启。
 *
 * 开启后 `Host` 白名单额外接受 `allowedProxyHosts`，且 `isLocalRequest()` 不再用源地址
 * 判定本机（代理会把所有请求都变成回环，保留"回环免鉴权"等于整层失效）。
 */
export function isTrustProxyEnabled() {
	return Boolean(__APP_CONFIG__?.server?.trustProxy);
}

/** 配置里的代理域名：小写、去尾点，忽略非法与带端口的写法（配置约定不含端口） */
function proxyHostnames() {
	const configured = __APP_CONFIG__?.server?.allowedProxyHosts;
	if (!Array.isArray(configured)) {
		return [];
	}
	return configured
		.filter((host): host is string => typeof host === 'string' && !!host.trim())
		.map((host) => host.trim().toLowerCase().replace(/\.+$/, ''))
		.filter((host) => host && !host.includes(':'));
}

/** `Host` 校验的完整白名单：本机名 + （开启代理时）代理域名 */
export function allowedHostnames() {
	const names = new Set(localHostnames());
	if (isTrustProxyEnabled()) {
		for (const host of proxyHostnames()) {
			names.add(host);
		}
	}
	return names;
}

/** 仅测试用：丢弃缓存，让下一次调用重新枚举 */
export function resetLocalHostnames() {
	cache = null;
}

/**
 * 从 `Host` 头里取出主机名：去掉端口、IPv6 方括号与结尾的点。
 *
 * 三种形态都要认：`localhost:47824`、`[::1]:47824`、裸 IPv6 的 `::1`。
 */
export function hostNameOf(hostHeader: string | undefined) {
	const value = (hostHeader ?? '').trim();
	if (!value) {
		return '';
	}
	let name: string;
	if (value.startsWith('[')) {
		const end = value.indexOf(']');
		if (end <= 1) {
			return '';
		}
		name = value.slice(1, end);
	} else {
		const first = value.indexOf(':');
		// 恰好一个冒号才是「主机:端口」；`::1` 这种裸 IPv6 保留整串
		name = first >= 0 && first === value.lastIndexOf(':') ? value.slice(0, first) : value;
	}
	// `http://localhost.:47824` 带尾点的写法一样能用，去掉再比较
	return name.toLowerCase().replace(/\.+$/, '');
}

/** Host 头是否指向本机 */
export function isAllowedHost(hostHeader: string | undefined, allowed = allowedHostnames()) {
	const name = hostNameOf(hostHeader);
	return !!name && allowed.has(name);
}

/** 回环地址（已去掉 `::ffff:` 前缀的形式） */
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1']);

/** 取客户端地址，双栈监听时 IPv4 会以 `::ffff:192.168.1.5` 的形式出现，统一剥掉前缀 */
export function clientAddress(ctx: Context) {
	const address = (ctx.request.socket.remoteAddress ?? '').toLowerCase();
	return address.startsWith('::ffff:') ? address.slice(7) : address;
}

/** 请求是否来自回环地址（本机进程） */
export function isLoopbackRequest(ctx: Context) {
	return LOOPBACK_ADDRESSES.has(clientAddress(ctx));
}

/**
 * 请求是否来自本机：回环地址，或本机某个网卡地址。
 *
 * 用内网 IP 打开页面时源地址是自己的网卡 IP，仍然是本机操作。局域网其他设备无法伪造
 * 这个源地址——TCP 三次握手要收到回包，伪造了也建立不了连接。
 *
 * **开启 `trustProxy` 后恒为 false**：前置代理会把所有请求都变成回环，若还保留
 * "回环即本机"，写接口就等于对整条代理链路开放。此时写操作只认 admin 权限的设备。
 */
export function isLocalRequest(ctx: Context) {
	if (isTrustProxyEnabled()) {
		return false;
	}
	const address = clientAddress(ctx);
	return !!address && localHostnames().has(address);
}
