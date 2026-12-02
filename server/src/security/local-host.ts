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
 * 扩展点：自定义域名 / 反向代理。**当前没有实现，故意留空。**
 *
 * 名单里只装「本机自己的名字」，所以局域网里用 IP、`localhost`、计算机名都能过，而
 * `http://nas.lan:47823` 这种自己起名的域名会被 403。以后要支持（比如部署到 NAS），
 * 校验逻辑不用动，三步就够：
 *
 * 1. `shared/config.d.ts` 的 `server` 段加 `allowedHosts: string[]`，含义是
 *    「额外放行的主机名，不含端口」（同段已有 `allowedImageExtensions` 可作写法参考）；
 * 2. `config.yaml` 里给默认空列表——解析器会遍历配置字段自动带上
 *    `SERVER_ALLOWED_HOSTS` 环境变量与 `--server.allowedHosts` 命令行覆盖，不用另写代码；
 * 3. 本函数把配置值 `toLowerCase()`、去掉结尾的点后并进 `names`；`isAllowedHost()`
 *    与 `hostGuard()` 一个字都不用改。
 *
 * 放宽的代价要记住：域名只要能解析到本机，DNS rebinding 也能借它进来，所以这份列表
 * 必须是用户自己写的字面量，绝不能取自请求头或任何客户端可控的输入。
 *
 * 本机全部可用的主机名：回环、网卡地址、计算机名、模拟器别名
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
export function isAllowedHost(hostHeader: string | undefined, allowed = localHostnames()) {
	const name = hostNameOf(hostHeader);
	return !!name && allowed.has(name);
}

/** 回环地址（已去掉 `::ffff:` 前缀的形式） */
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1']);

/** 取客户端地址，双栈监听时 IPv4 会以 `::ffff:192.168.1.5` 的形式出现，统一剥掉前缀 */
function remoteAddress(ctx: Context) {
	const address = (ctx.request.socket.remoteAddress ?? '').toLowerCase();
	return address.startsWith('::ffff:') ? address.slice(7) : address;
}

/** 请求是否来自回环地址（本机进程） */
export function isLoopbackRequest(ctx: Context) {
	return LOOPBACK_ADDRESSES.has(remoteAddress(ctx));
}

/**
 * 请求是否来自本机：回环地址，或本机某个网卡地址。
 *
 * 用内网 IP 打开页面时源地址是自己的网卡 IP，仍然是本机操作。局域网其他设备无法伪造
 * 这个源地址——TCP 三次握手要收到回包，伪造了也建立不了连接。
 */
export function isLocalRequest(ctx: Context) {
	const address = remoteAddress(ctx);
	return !!address && localHostnames().has(address);
}
