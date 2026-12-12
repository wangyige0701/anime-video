/**
 * 流光占位的动画相位。
 *
 * 每个占位块自己跑 CSS 动画时，开始时间各不相同——滚动中新出现的占位与屏幕上已经在
 * 跑的那几块会各走各的，看起来像一堆碎片在闪。把「全局已经流逝的时间」作为负延迟
 * 加进去，所有占位就被对齐到同一条时间轴上：无论什么时候插入，高光都扫在同一位置。
 *
 * 时长只有一处定义（`assets/root.scss` 的 `--shimmer-duration`），这里读出来换算成毫秒。
 * 读不到（未注入样式、测试环境）时退回与 CSS 相同的 1.8s，保证动画不会因为拿不到变量而停住。
 */

const FALLBACK_DURATION_MS = 1800;
/** 页面级只读一次：`getComputedStyle` 每帧调用代价不小，而变量不会在运行期变 */
let cachedDuration = 0;
/** 全局零点：页面加载时记一次，之后所有相位都相对它计算 */
const startedAt = performance.now();

function shimmerDuration() {
	if (cachedDuration) {
		return cachedDuration;
	}
	const raw = getComputedStyle(document.documentElement).getPropertyValue('--shimmer-duration').trim();
	const value = parseFloat(raw);
	cachedDuration =
		Number.isFinite(value) && value > 0 ? (raw.endsWith('ms') ? value : value * 1000) : FALLBACK_DURATION_MS;
	return cachedDuration;
}

/** 当前应使用的 `animation-delay`：负值让动画从「已经跑了这么久」的位置接上 */
export function shimmerPhase() {
	const elapsed = (performance.now() - startedAt) % shimmerDuration();
	return `-${Math.round(elapsed)}ms`;
}
