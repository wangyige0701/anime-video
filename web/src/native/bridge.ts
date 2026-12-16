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
	/** 读当前窗口亮度，返回 `{ ok, value }`（0..1）；浏览器里没有这个概念 */
	getBrightness?(): string;
	/** 设置窗口亮度，`value < 0` 交还系统 */
	setBrightness?(value: number): string;
	/** 状态栏底色，`color` 形如 `#0c0a14`；图标明暗由壳按亮度决定 */
	setStatusBarColor?(color: string): string;
	/** 执行写语句，`payload` 为 `{ statements: [{ sql, args }] }` */
	dbExec?(payload: string): string;
	/** 执行查询，`payload` 为 `{ sql, args }`，返回 `{ rows: [] }` */
	dbQuery?(payload: string): string;
	/**
	 * 网页内配对成功后回写新的配对 token。
	 *
	 * 网页配对（`PairingGate`）拿到的 token 只种在 WebView cookie 里，壳的
	 * SharedPreferences 还留着旧值；下次启动 `MainActivity` 会用旧 token 覆盖
	 * cookie，用户又被弹回配对页。配对成功后必须把它同步回原生存储。
	 */
	updateToken?(token: string): string;
	/** 打开连接页以切换服务端或重新配对；壳会结束当前播放器界面 */
	openConnect?(): string;
	/** 读取壳当前保存的服务端信息，返回 `{ ok, host, webPort, apiPort, secure }` */
	serverInfo?(): string;
}

export interface NativeResult {
	ok: boolean;
	message?: string;
	/** 部分方法带返回值：例如 `getBrightness` 的当前亮度 */
	value?: number;
}

declare global {
	interface Window {
		__APP_NATIVE__?: NativeShellBridge;
		/**
		 * 物理返回交给页面判断：返回 `true` 表示页面已经处理（嵌套路由回退、
		 * 关闭播放器等），壳不再动作。
		 */
		__APP_HANDLE_BACK__?: () => boolean;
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
