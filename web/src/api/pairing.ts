import { ServerRoot } from '~shared/server-route-config';
import { API } from '@/api';
import { describeBrowser } from '@/utils/device';

/**
 * 设备配对接口。
 *
 * 配对码只在本机可读：服务端按回环地址判断，手机与其它电脑打开这一段会收到 403。
 * 这是有意的——配对码是「人在机器前」的证明。
 */
export interface PairingCodeView {
	code: string;
	expiresAt: number;
	ttlSeconds: number;
}

export interface PairingStatusView {
	/** 是否开启了配对校验 */
	required: boolean;
	/** 当前设备是否已通过（本机查看时恒为 true） */
	paired: boolean;
	/**
	 * 当前设备的权限：`admin` 可修改片库与配置，`read` 只能浏览与播放。
	 * 本机访问恒为 `admin`；局域网设备未配对时为 `null`。
	 */
	scope: 'read' | 'admin' | null;
	/** 已配对设备数，非本机查看时为 null */
	tokenCount: number | null;
	/** 其中持有管理权限的设备数，非本机查看时为 null */
	adminTokenCount: number | null;
	codeExpiresAt: number | null;
}

const PAIRING_URL = ServerRoot.PAIR;

export function getPairingCode() {
	return API.get<any, PairingCodeView>(`${PAIRING_URL}/code`, {});
}

/**
 * 强制换一个新码，旧的立即作废。
 *
 * 与 `getPairingCode()` 的区别：后者在有效期内返回的是同一个码（页面刷新不该换掉
 * 刚发给用户的码），所以「重新生成」必须走这个 POST。
 */
export function regeneratePairingCode() {
	return API.post<any, PairingCodeView>(`${PAIRING_URL}/code`, null, {});
}

export function getPairingStatus() {
	return API.get<any, PairingStatusView>(`${PAIRING_URL}/status`, {});
}

/** 配对结果：浏览器侧还会收到同站 cookie，这里返回的 token 供原生客户端使用 */
export interface PairResult {
	token: string;
	header: string;
	scope: 'read' | 'admin';
}

/**
 * 提交配对码换 token。
 *
 * 浏览器不需要自己保存返回值：服务端 `Set-Cookie` 种的是同站 HttpOnly cookie，
 * 页面与 API 只是端口不同（同站），后续请求会自动带上；手机浏览器直接配对也能用，
 * 不必先装 APK。
 *
 * 顺带上报浏览器与系统名：服务端把它记进设备列表，之后在设置页看到的是
 * 「Chrome · Android」而不是「未知设备」。识别不出也只是名字粗略，不影响配对。
 */
/** 配对失败的原因显示在表单里，不要再弹一次全局浮层 */
const SILENT_ERROR = { silentError: true };

export function pairDevice(code: string) {
	const described = describeBrowser(typeof navigator === 'undefined' ? '' : navigator.userAgent);
	return API.post<any, PairResult>(
		`${PAIRING_URL}/`,
		{ code, name: described.name, platform: described.platform },
		SILENT_ERROR,
	);
}

/** 一台已配对设备。不含任何凭据，只有展示与排查用的信息 */
export interface PairedDeviceView {
	id: string;
	/** 设备名：机型或浏览器名；升级前配对的设备为空串 */
	name: string;
	platform: string;
	scope: 'read' | 'admin';
	createdAt: number;
	lastSeenAt: number;
	/** 首次配对的来源地址 */
	createdIp: string;
	/** 最近一次请求的来源地址（随 DHCP 变化） */
	lastIp: string;
}

/** 已配对设备清单：只有本机能读，局域网设备会收到 403 */
export function getPairedDevices() {
	return API.get<any, { devices: PairedDeviceView[] }>(`${PAIRING_URL}/devices`, {});
}

/** 撤销单台设备；其它设备与配对码不受影响 */
export function revokePairedDevice(id: string) {
	return API.delete<any, { revoked: boolean }>(`${PAIRING_URL}/devices/${encodeURIComponent(id)}`, {});
}

/** 清除全部已配对设备，所有客户端需要重新配对 */
export function resetPairing() {
	return API.post<any, { revoked: number }>(`${PAIRING_URL}/reset`, null, {});
}
