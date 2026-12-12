export function formatPercentage(value: number) {
	return `${Math.round(value)}%`;
}

export function formatMemory(used: number, total: number) {
	return `${formatBytes(used)} / ${formatBytes(total)}`;
}

export function formatBytes(bytes: number) {
	const gib = 1024 ** 3;
	return `${(bytes / gib).toFixed(1)} GB`;
}

/**
 * 文件体积 → `12 KB` / `1.4 MB`。
 *
 * 与 `formatBytes` 分开：那个是给内存总量用的（只出 GB，一块 20KB 的图片会显示成
 * 「0.0 GB」）。这里按最常见的量级选单位，图片清理列表才有可读数字。
 */
export function formatFileSize(bytes: number) {
	if (!Number.isFinite(bytes) || bytes <= 0) {
		return '0 KB';
	}
	if (bytes < 1024 * 1024) {
		return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	}
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function normalizePercentage(value: number) {
	return Math.min(Math.max(value, 0), 100);
}

/**
 * 时间戳 → `YYYY-MM-DD HH:mm`（本地时区）。
 *
 * 设备列表要回答的是「这台是什么时候配的、最近什么时候来过」：相对时间（「3 天前」）
 * 在排查「这个不认识的设备是不是昨天那台」时反而不好用，固定格式也便于上下对齐。
 * 只到分钟——秒对这类记录没有意义，反而让一列数字更难扫。
 */
export function formatMoment(ms: number) {
	if (!Number.isFinite(ms) || ms <= 0) {
		return '—';
	}
	const date = new Date(ms);
	const pad = (value: number) => String(value).padStart(2, '0');
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
