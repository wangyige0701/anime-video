/**
 * 页面生命周期适配：可见性变化与屏幕常亮。
 *
 * `keepAwake` 是幂等开关：播放中打开、暂停或卸载时关闭。壳存在时交给原生
 * `FLAG_KEEP_SCREEN_ON`（不受页面可见性与省电策略影响），否则用 Wake Lock。
 * 页面切到后台时系统会自行释放唤醒锁，因此回到前台要重新申请；申请失败
 * （省电模式、权限策略、不可见）一律静默，不影响播放。
 */

import { callNative } from '@/native/bridge';

type WakeLockSentinelLike = Pick<WakeLockSentinel, 'released' | 'release' | 'addEventListener'>;

let sentinel: WakeLockSentinelLike | null = null;
let pending: Promise<void> | null = null;
let wantAwake = false;
let visibilityBound = false;
/** 当前是否由壳保持常亮；与 `sentinel` 互斥，同一时刻只走一条路 */
let nativeKept = false;

function getDocument() {
	return typeof document === 'undefined' ? null : document;
}

function isHidden() {
	return Boolean(getDocument()?.hidden);
}

/** 订阅可见性事件，返回取消订阅函数 */
function observeVisibility(listener: () => void) {
	const doc = getDocument();
	if (!doc) {
		return () => {};
	}
	doc.addEventListener('visibilitychange', listener);
	return () => doc.removeEventListener('visibilitychange', listener);
}

/** 页面进入后台；用于暂停播放，避免切走后继续出声 */
function onHidden(handler: () => void) {
	return observeVisibility(() => {
		if (isHidden()) {
			handler();
		}
	});
}

/** 页面回到前台；用于补齐后台被释放的资源 */
function onVisible(handler: () => void) {
	return observeVisibility(() => {
		if (!isHidden()) {
			handler();
		}
	});
}

function getWakeLock() {
	const wakeLock = typeof navigator === 'undefined' ? undefined : navigator.wakeLock;
	return wakeLock ?? null;
}

function keepAwake(enabled: boolean) {
	wantAwake = enabled;
	// 壳内优先交给原生：WebView 的 Wake Lock 在部分 ROM 上会被省电策略直接忽略
	if (applyNativeAwake(enabled)) {
		if (!enabled) {
			// 从 Wake Lock 切到原生又关掉时，避免残留一把已经无人持有的锁
			void release();
		}
		return Promise.resolve();
	}
	bindVisibility();
	return enabled ? acquire() : release();
}

/** 当前是否持有唤醒锁；主要给测试与诊断用 */
function isAwakeKept() {
	if (nativeKept) {
		return true;
	}
	return Boolean(sentinel && !sentinel.released);
}

/** 通过原生桥开关屏幕常亮；桥缺失或调用失败返回 false，交给 Wake Lock */
function applyNativeAwake(enabled: boolean) {
	const result = callNative((bridge) => bridge.keepScreenOn(enabled));
	if (!result?.ok) {
		return false;
	}
	nativeKept = enabled;
	// 两条路不会同时生效：切到原生之后放弃已有的唤醒锁，切回来时再重新申请
	if (enabled && sentinel) {
		void release();
	}
	return true;
}

function bindVisibility() {
	const doc = getDocument();
	if (visibilityBound || !doc) {
		return;
	}
	visibilityBound = true;
	// 只在需要常亮期间响应回前台；`wantAwake` 为 false 时直接跳过
	doc.addEventListener('visibilitychange', () => {
		if (!wantAwake || isHidden()) {
			return;
		}
		void acquire();
	});
}

function acquire(): Promise<void> {
	if (sentinel?.released) {
		sentinel = null;
	}
	if (!wantAwake || sentinel || nativeKept) {
		return pending ?? Promise.resolve();
	}
	if (pending) {
		return pending;
	}
	const wakeLock = getWakeLock();
	if (!wakeLock || isHidden()) {
		return Promise.resolve();
	}
	pending = wakeLock.request('screen').then(attach, detach);
	return pending;
}

function attach(next: WakeLockSentinelLike) {
	pending = null;
	if (!wantAwake) {
		void releaseSentinel(next);
		return;
	}
	sentinel = next;
	next.addEventListener?.('release', () => {
		if (sentinel === next) {
			sentinel = null;
		}
	});
}

function detach() {
	pending = null;
}

async function release() {
	const current = sentinel;
	sentinel = null;
	if (current) {
		await releaseSentinel(current);
	}
}

async function releaseSentinel(target: WakeLockSentinelLike) {
	try {
		await target.release();
	} catch {
		// 已经释放或页面已卸载
	}
}

export const playerLifecycle = {
	isHidden,
	onHidden,
	onVisible,
	keepAwake,
	isAwakeKept,
};
