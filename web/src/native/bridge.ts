/**
 * 原生壳桥（安卓 WebView / 未来的 Electron）。
 *
 * 桥只在壳里存在：普通浏览器访问时 `window.__APP_NATIVE__` 为 undefined，
 * 所有调用点都必须能退回浏览器 API。因此这里只做两件事——判定桥是否可用，
 * 以及在调用后把「JSON 字符串」结果解析成对象。
 *
 * 约定：桥方法一律同步返回字符串 `{"ok":true,...}` 或 `{"ok":false,"message":"..."}`。
 * 不用异常传递错误：`addJavascriptInterface` 抛出的 Java 异常在 WebView 里表现成
 * 一段无法识别的错误信息，壳侧排查成本很高。
 */

/**
 * 桥方法一律扁平声明：`addJavascriptInterface` 只暴露带注解的方法，返回对象
 * 或对象属性都拿不到，所以数据库能力不能做成 `bridge.database.exec()`。
 */
export interface NativeShellBridge {
	platform(): string;
	appVersion(): string;
	/** 把 PNG 写入剪贴板与相册，`base64` 为不含前缀的编码内容 */
	saveImage(base64: string): string;
	/** 屏幕常亮开关，幂等 */
	keepScreenOn(enabled: boolean): string;
	/** 执行写语句，`payload` 为 `{ statements: [{ sql, args }] }` */
	dbExec?(payload: string): string;
	/** 执行查询，`payload` 为 `{ sql, args }`，返回 `{ rows: [] }` */
	dbQuery?(payload: string): string;
}

export interface NativeResult {
	ok: boolean;
	message?: string;
}

declare global {
	interface Window {
		__APP_NATIVE__?: NativeShellBridge;
	}
}

/** 取原生桥；浏览器里返回 null，调用方据此走回退路径 */
export function getNativeBridge(): NativeShellBridge | null {
	if (typeof window === 'undefined') {
		return null;
	}
	return window.__APP_NATIVE__ ?? null;
}

/** 原生 SQLite 是否可用；引擎选择与诊断用 */
export function isNativeDatabaseSupported() {
	const bridge = getNativeBridge();
	return typeof bridge?.dbExec === 'function' && typeof bridge?.dbQuery === 'function';
}

/**
 * 调用桥方法并把结果解析成对象。
 *
 * 桥方法缺失、返回非 JSON、或宿主直接抛异常，统一返回 `null`——对调用方而言
 * 「桥这条路没成功」，继续走浏览器回退即可，不需要区分是哪种失败。
 */
export function callNative(invoke: (bridge: NativeShellBridge) => string): NativeResult | null {
	const bridge = getNativeBridge();
	if (!bridge) {
		return null;
	}
	try {
		const raw = invoke(bridge);
		if (typeof raw !== 'string' || raw.length === 0) {
			return null;
		}
		const parsed = JSON.parse(raw) as NativeResult;
		return typeof parsed?.ok === 'boolean' ? parsed : null;
	} catch {
		return null;
	}
}
