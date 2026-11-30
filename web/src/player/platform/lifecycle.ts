/**
 * 页面生命周期适配：可见性变化与屏幕常亮。
 *
 * `keepAwake` 是幂等开关：播放中打开、暂停或卸载时关闭。页面切到后台时系统会
 * 自行释放唤醒锁，因此回到前台要重新申请；申请失败（省电模式、权限策略、
 * 不可见）一律静默，不影响播放。
 */

type WakeLockSentinelLike = Pick<WakeLockSentinel, 'released' | 'release' | 'addEventListener'>;

let sentinel: WakeLockSentinelLike | null = null;
let pending: Promise<void> | null = null;
let wantAwake = false;
let visibilityBound = false;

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
	bindVisibility();
	return enabled ? acquire() : release();
}

/** 当前是否持有唤醒锁；主要给测试与诊断用 */
function isAwakeKept() {
	return Boolean(sentinel && !sentinel.released);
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
	if (!wantAwake || sentinel) {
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
