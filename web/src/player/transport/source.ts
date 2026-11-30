/**
 * 播放源的版本与地址快照。
 *
 * 切源后旧 hls 实例与旧请求的回调仍会到达，必须按版本（已知时再按地址）过滤，
 * 否则上一集的字幕、缓冲或错误会写到当前源上。`VideoPlayer` 的进度恢复也依赖
 * 版本号，二者规则一致，这里抽成可单测的对象。
 */
export interface SourceTracker {
	/** 当前最新版本，每次 `next()` 递增 */
	readonly version: number;
	/** 递增并返回新版本，调用方拿它做异步校验 */
	next(): number;
	/** 标记某个版本已成为活动源 */
	activate(version: number, url: string): void;
	/** 清空活动源并让在途回调失效（停止播放、销毁时调用） */
	clear(): void;
	/** 事件是否属于当前活动源；`url` 缺省时只比较版本 */
	isCurrent(url?: string): boolean;
}

export function createSourceTracker(): SourceTracker {
	let version = 0;
	let activeVersion = 0;
	let activeUrl = '';

	return {
		get version() {
			return version;
		},
		next() {
			version += 1;
			return version;
		},
		activate(nextVersion, url) {
			activeVersion = nextVersion;
			activeUrl = url;
		},
		clear() {
			version += 1;
			activeVersion = 0;
			activeUrl = '';
		},
		isCurrent(url) {
			return activeVersion === version && (!url || url === activeUrl);
		},
	};
}
