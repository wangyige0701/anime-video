/**
 * 展示图的重编码（canvas 压缩）。
 *
 * 为什么要在浏览器里做：片库里的海报是用户随手存的原图，常见 1300–4000px。
 * 卡片只显示 183px、详情页海报 220px，浏览器把原图缩到 1/7–1/20 显示时用的降采样
 * 质量有限，细线、文字、大面积渐变会出现锯齿与摩尔纹——这就是「预览失真」的来源。
 * 先把图缩到「显示尺寸 × DPR」再交给浏览器，只剩 1–2 倍缩放，观感反而更锐利，
 * 顺带把 400KB–2MB 的原图压成几十 KB。
 *
 * 预算取业界通用口径（web.dev / HTTP Archive）：内容图 ≤ 200KB、全宽大图 ≤ 500KB，
 * 尺寸按显示尺寸 × 2（更高 DPI 的额外像素肉眼分辨不出），JPEG/WebP 质量 75–85 是
 * 「视觉无损」区间，再往上只是白加体积。对应到本项目：
 *
 * - 小于 200KB 的图不压：重编码的收益抵不过一次有损损失；
 * - 压缩结果上限 500KB：超过就继续降质量（按显示尺寸算的目标一般远低于这个值）；
 * - 质量从 0.85 起步、最低 0.7：再低细节就糊了，宁可用原图。
 *
 * 体积判断在解码之前：200KB 以下的图直接跳过，不做无谓的解码与重编码；
 * 代价是「体积很小但尺寸极大」的纯色图不会被缩尺寸，但这类图本来就没有细节可失真。
 */

/** 压缩预算：改这些值等于改全站图片的观感与体积，谨慎 */
export const IMAGE_BUDGET = {
	/** 低于该体积不压缩（200KB = 内容图的通用上限） */
	skipBytes: 200 * 1024,
	/** 压缩结果上限，超了就继续降质量 */
	maxBytes: 500 * 1024,
	/** 高 DPI 倍数上限：3x 屏多出来的像素看不出，只会白占体积 */
	maxDpr: 2,
	/** 单边像素上限，防止超宽横幅把画布撑爆 */
	maxSide: 2048,
	/** 目标宽度下限：图标级尺寸被压到 80px 以下会在高分屏上糊 */
	minWidth: 240,
	/**
	 * 原图宽度超过目标的这个倍数才值得缩放。
	 *
	 * 400px 的图显示在 366px 的目标里只差 9%，重编码换来的十几 KB 不值得一次有损损失；
	 * 1.25 是「肉眼开始能看出差别」的经验阈值。
	 */
	sizeTolerance: 1.25,
	/** 起始质量：WebP 0.85 与 JPEG 0.9 视觉相当（75–85 区间的上沿） */
	startQuality: 0.85,
	/** 质量下限：再低细节会糊，不如保留原图 */
	minQuality: 0.7,
	/** 同时进行的压缩任务数：解码 + 编码都吃主线程，排队避免长任务卡顿 */
	concurrency: 3,
	/** objectURL 缓存条数：超过就淘汰最旧的一条并释放 */
	cacheSize: 64,
} as const;

export interface CompressionPlanInput {
	/** 原图字节数 */
	bytes: number;
	/** 原图像素尺寸 */
	naturalWidth: number;
	naturalHeight: number;
	/** 容器 CSS 宽度（页面实际显示宽度） */
	displayWidth: number;
	devicePixelRatio?: number;
}

export interface CompressionPlan {
	/** 是否需要重编码；false 表示直接用原图 */
	needed: boolean;
	/** 目标像素尺寸（needed 为 false 时等于原图尺寸） */
	width: number;
	height: number;
}

/**
 * 算出「这张图要不要压、压到多大」。
 *
 * 纯函数，不碰 DOM：预算规则全部集中在这里，测试与组件共用同一份判断。
 */
export function planImageCompression({
	bytes,
	naturalWidth,
	naturalHeight,
	displayWidth,
	devicePixelRatio = 1,
}: CompressionPlanInput): CompressionPlan {
	const natural = { width: naturalWidth, height: naturalHeight };
	// 尺寸还没测出来（隐藏容器、首帧）或图本身就是坏的：先不碰它
	if (naturalWidth <= 0 || naturalHeight <= 0 || displayWidth <= 0) {
		return { needed: false, ...natural };
	}
	const scale = Math.min(Math.max(devicePixelRatio, 1), IMAGE_BUDGET.maxDpr);
	const targetWidth = Math.min(
		IMAGE_BUDGET.maxSide,
		Math.max(IMAGE_BUDGET.minWidth, Math.round(displayWidth * scale)),
	);
	// 原图只比目标宽一点点时重编码没有任何可感知收益
	const oversized = naturalWidth > targetWidth * IMAGE_BUDGET.sizeTolerance;
	const heavy = bytes > IMAGE_BUDGET.skipBytes;
	if (!oversized && !heavy) {
		return { needed: false, ...natural };
	}
	// 只有尺寸确实超标才缩：体积超标、尺寸合适的图走原尺寸重编码，别为省几 KB 掉尺寸
	const width = oversized ? Math.min(targetWidth, naturalWidth) : naturalWidth;
	return {
		needed: true,
		width,
		height: Math.max(1, Math.round((width * naturalHeight) / naturalWidth)),
	};
}

/** 已压缩结果：objectURL 与它的像素尺寸，供调用方决定是否接受 */
export interface CompressedImage {
	url: string;
	width: number;
	height: number;
	/** 压缩后的字节数 */
	bytes: number;
	/** 原图字节数，便于日志与排查 */
	originalBytes: number;
}

interface CacheEntry {
	promise: Promise<CompressedImage | null>;
	url: string | null;
}

/** 同一张图在同一目标尺寸下只压一次：列表滚上滚下、详情页来回切都会命中 */
const cache = new Map<string, CacheEntry>();

let running = 0;
const waiting: (() => void)[] = [];

/** 简单的并发闸门：没有它，一屏 40 张图同时解码会连续产生几十毫秒的长任务 */
async function acquire() {
	if (running < IMAGE_BUDGET.concurrency) {
		running += 1;
		return;
	}
	await new Promise<void>((resolve) => waiting.push(resolve));
	running += 1;
}

function release() {
	running -= 1;
	waiting.shift()?.();
}

function remember(key: string, promise: Promise<CompressedImage | null>) {
	const entry: CacheEntry = { promise, url: null };
	cache.set(key, entry);
	void promise.then((result) => {
		entry.url = result ? result.url : null;
	});
	if (cache.size > IMAGE_BUDGET.cacheSize) {
		const oldestKey = cache.keys().next().value;
		if (oldestKey) {
			const oldest = cache.get(oldestKey);
			cache.delete(oldestKey);
			// 释放延迟到 promise 落地：任务还在飞的时候拿不到 URL
			void oldest?.promise.then((result) => {
				if (result) {
					URL.revokeObjectURL(result.url);
				}
			});
		}
	}
	return promise;
}

/** 检测浏览器支持哪种画布编码格式：WebP 同观感小 25–35%，不支持时才退回 JPEG */
let preferredType: string | null = null;

function encodeType() {
	if (preferredType) {
		return preferredType;
	}
	const probe = document.createElement('canvas');
	probe.width = 1;
	probe.height = 1;
	preferredType = probe.toDataURL('image/webp').startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';
	return preferredType;
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number) {
	return new Promise<Blob | null>((resolve) => {
		canvas.toBlob((blob) => resolve(blob), type, quality);
	});
}

/**
 * 在体积预算内编码。
 *
 * 逐档降质量而不是一步到位：多数图 0.85 就已达标，少数细节密集的图才需要降；
 * 全部档位都超预算时返回最后（最小）的那一份——它至少比原图小，仍比原图清晰。
 */
async function encodeWithinBudget(canvas: HTMLCanvasElement) {
	const type = encodeType();
	let smallest: Blob | null = null;
	for (let quality = IMAGE_BUDGET.startQuality; quality >= IMAGE_BUDGET.minQuality - 1e-6; quality -= 0.05) {
		const blob = await toBlob(canvas, type, quality);
		if (!blob) {
			return null;
		}
		if (!smallest || blob.size < smallest.size) {
			smallest = blob;
		}
		if (blob.size <= IMAGE_BUDGET.maxBytes) {
			return blob;
		}
	}
	return smallest;
}

async function runCompression(src: string, displayWidth: number, devicePixelRatio: number) {
	const response = await fetch(src, { credentials: 'include', cache: 'force-cache' });
	if (!response.ok) {
		return null;
	}
	const source = await response.blob();
	// 预算内的图不压：解码与重编码的成本换来的是质量损失
	if (source.size <= IMAGE_BUDGET.skipBytes) {
		return null;
	}
	const bitmap = await createImageBitmap(source);
	try {
		const plan = planImageCompression({
			bytes: source.size,
			naturalWidth: bitmap.width,
			naturalHeight: bitmap.height,
			displayWidth,
			devicePixelRatio,
		});
		if (!plan.needed) {
			return null;
		}
		// 一次到位的高质量缩放：交给浏览器自己的滤波器，比 drawImage 逐级缩小更锐利
		const scaled =
			plan.width === bitmap.width && plan.height === bitmap.height
				? bitmap
				: await createImageBitmap(source, {
						resizeWidth: plan.width,
						resizeHeight: plan.height,
						resizeQuality: 'high',
					});
		const canvas = document.createElement('canvas');
		canvas.width = plan.width;
		canvas.height = plan.height;
		const context = canvas.getContext('2d');
		if (!context) {
			return null;
		}
		context.imageSmoothingEnabled = true;
		context.imageSmoothingQuality = 'high';
		context.drawImage(scaled, 0, 0, plan.width, plan.height);
		if (scaled !== bitmap) {
			scaled.close();
		}
		const blob = await encodeWithinBudget(canvas);
		// 画布交还给 GC：2048px 的 RGBA 画布是 16MB，留着就是白占内存
		canvas.width = 0;
		canvas.height = 0;
		if (!blob) {
			return null;
		}
		return {
			url: URL.createObjectURL(blob),
			width: plan.width,
			height: plan.height,
			bytes: blob.size,
			originalBytes: source.size,
		};
	} finally {
		bitmap.close();
	}
}

/**
 * 取一张图的展示版本。
 *
 * 返回 `null` 表示「不用换图」——体积在预算内、尺寸已经合适、或压缩失败，
 * 调用方保持原图即可。失败不抛错：图片是最不该阻塞页面的资源。
 */
export function compressImageForDisplay(
	src: string,
	options: { displayWidth: number; devicePixelRatio?: number },
): Promise<CompressedImage | null> {
	if (!src) {
		return Promise.resolve(null);
	}
	const devicePixelRatio = options.devicePixelRatio ?? (globalThis.devicePixelRatio || 1);
	const scale = Math.min(Math.max(devicePixelRatio, 1), IMAGE_BUDGET.maxDpr);
	const targetWidth = Math.min(
		IMAGE_BUDGET.maxSide,
		Math.max(IMAGE_BUDGET.minWidth, Math.round(options.displayWidth * scale)),
	);
	const key = `${src}|${targetWidth}`;
	const cached = cache.get(key);
	if (cached) {
		return cached.promise;
	}
	const promise = (async () => {
		await acquire();
		try {
			return await runCompression(src, options.displayWidth, devicePixelRatio);
		} catch {
			// 跨域图（例如 Bangumi 远程封面）没有 CORS 头，fetch 会直接失败：
			// 这类图退回原图，不弹错、不阻塞
			return null;
		} finally {
			release();
		}
	})();
	return remember(key, promise);
}
