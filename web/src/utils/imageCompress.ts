/**
 * 展示图的重编码（canvas 压缩）。
 *
 * 为什么要在浏览器里做：片库里的海报是用户随手存的原图，常见 1300–4000px。
 * 卡片只显示 183px、详情页海报 220px，浏览器把原图缩到 1/7–1/20 显示时用的降采样
 * 质量有限，细线、文字、大面积渐变会出现锯齿与摩尔纹——这就是「预览失真」的来源。
 * 先把图缩到「海报基准宽 × 清晰度倍数」再交给浏览器，只剩 1–2 倍缩放，观感反而更锐利，
 * 顺带把 400KB–2MB 的原图压成几十 KB。
 *
 * 规则不是「按原图乘一个固定比例」，也不是「按容器实测宽度」：目标宽度 = **海报基准宽
 * 220 × 清晰度倍数**（默认 2.5，设置页可调 1–4）。因此同一张 1366 宽的海报会被压到
 * 550px（剩 40%），而 400 宽的封面本来就没超出目标，原样保留——大图压得狠、小图压得
 * 少，来自这条规则本身，不需要额外的分级参数。固定基准而不是各处容器宽度，是为了让
 * 列表与详情共用同一份 blob（见 `displayTargetWidth()`）。
 *
 * 质量固定 0.85（WebP，与 JPEG 0.9 视觉相当）：体积主要由像素决定，为凑 KB 降质量
 * 只会掉清晰度，所以不设结果体积上限、也不做逐档试探。
 *
 * 体积判断在解码之前：阈值以下的图直接跳过，不做无谓的解码与重编码；
 * 代价是「体积很小但尺寸极大」的纯色图不会被缩尺寸，但这类图本来就没有细节可失真。
 */

/** 压缩预算：改这些值等于改全站图片的观感与体积，谨慎 */
export const IMAGE_BUDGET = {
	/** 默认体积阈值（设置页滑块可改，范围见 `utils/imageSettings.ts`） */
	defaultMinBytes: 200 * 1024,
	/** 默认清晰度倍数（与 `IMAGE_PIXEL_RATIO.default` 一致，设置页可改 1–4） */
	defaultPixelRatio: 2.5,
	/** 清晰度倍数下限 / 上限：与 `IMAGE_PIXEL_RATIO` 保持一致 */
	minPixelRatio: 1,
	maxPixelRatio: 4,
	/** 单边像素上限，防止超宽横幅把画布撑爆 */
	maxSide: 2048,
	/** 目标宽度下限：图标级尺寸被压到 80px 以下会在高分屏上糊 */
	minWidth: 240,
	/**
	 * 海报基准显示宽度。
	 *
	 * 目标宽度 = 它 × 清晰度倍数，**不取容器实测宽度**。AppImage 只服务海报：
	 * 首页卡片 183px、详情页 220px，两处相差 20%。若各按自己的宽度算档位，
	 * 一旦倍数把两者分到不同档（3x 下 549 与 660 → 560 与 720），同一张原图就会被
	 * 编码两次、留下两份 blob。按最宽的一处（220）固定，全站同一张图只有一份；
	 * 小容器用大一点的图只是多几十 KB，比多一份 blob 划算。
	 */
	posterWidth: 220,
	/**
	 * 原图宽度超过目标的这个倍数才值得缩放。
	 *
	 * 400px 的图显示在 366px 的目标里只差 9%，重编码换来的十几 KB 不值得一次有损损失；
	 * 1.25 是「肉眼开始能看出差别」的经验阈值。
	 */
	sizeTolerance: 1.25,
	/** 固定质量：WebP 0.85 与 JPEG 0.9 视觉相当（75–85 区间的上沿） */
	quality: 0.85,
	/** 同时进行的压缩任务数：解码 + 编码都吃主线程，排队避免长任务卡顿 */
	concurrency: 3,
} as const;

export interface CompressionPlanInput {
	/** 原图字节数 */
	bytes: number;
	/** 原图像素尺寸 */
	naturalWidth: number;
	naturalHeight: number;
	/** 目标宽度（像素）：已由 `displayTargetWidth()` 算出并入档 */
	targetWidth: number;
	/** 体积阈值：低于它不压；缺省用 `IMAGE_BUDGET.defaultMinBytes`（设置页可改） */
	minBytes?: number;
}

export interface CompressionPlan {
	/** 是否需要重编码；false 表示直接用原图 */
	needed: boolean;
	/** 目标像素尺寸（needed 为 false 时等于原图尺寸） */
	width: number;
	height: number;
}

/**
 * 展示图的目标宽度：海报基准宽 × 清晰度倍数。
 *
 * 纯函数，全站唯一来源。**与容器实测宽度无关**是刻意的：列表卡片 183px 与详情页海报
 * 220px 若各算各的，倍数一变就会差出一档（3x 下 549 与 660），同一张原图被编码两次、
 * 生成两份 blob。固定基准后，同一张图在任何位置都是同一个目标宽度，只压一次。
 *
 * 不做「档位对齐」：目标来自设置而不是容器，同一档设置下本来就是同一个值（2.5x → 550），
 * 再加一层阶梯只会把 550 抬到 560——多出像素、多出体积，换不来任何一致性。
 */
export function displayTargetWidth(pixelRatio: number = IMAGE_BUDGET.defaultPixelRatio) {
	const ratio = Math.min(IMAGE_BUDGET.maxPixelRatio, Math.max(IMAGE_BUDGET.minPixelRatio, pixelRatio));
	return Math.min(
		IMAGE_BUDGET.maxSide,
		Math.max(IMAGE_BUDGET.minWidth, Math.round(IMAGE_BUDGET.posterWidth * ratio)),
	);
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
	targetWidth,
	minBytes = IMAGE_BUDGET.defaultMinBytes,
}: CompressionPlanInput): CompressionPlan {
	const natural = { width: naturalWidth, height: naturalHeight };
	// 尺寸还没测出来（隐藏容器、首帧）或图本身就是坏的：先不碰它
	if (naturalWidth <= 0 || naturalHeight <= 0 || targetWidth <= 0) {
		return { needed: false, ...natural };
	}
	// 原图只比目标宽一点点时重编码没有任何可感知收益
	const oversized = naturalWidth > targetWidth * IMAGE_BUDGET.sizeTolerance;
	const heavy = bytes > minBytes;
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

/**
 * 一张图的展示版本：objectURL 与字节数。
 *
 * 可能来自重编码（`compressed` 为真），也可能只是把原图包成一个 objectURL——
 * 后者是为了让 `<img>` 直接用已经 `fetch` 下来的那份字节，不再请求第二次。
 * 两种情况对调用方没有区别：给它一个 URL 就行。
 */
export interface DisplayImage {
	url: string;
	/** 展示版本的字节数（未压缩时等于原图） */
	bytes: number;
	/** 原图字节数，便于排查 */
	originalBytes: number;
	/** 是否真的重编码过 */
	compressed: boolean;
}

interface CacheEntry {
	promise: Promise<DisplayImage | null>;
	/** 落地后的结果（供同步查询）；还没压完时是 null */
	value: DisplayImage | null;
}

/**
 * 每个原图地址只保留**一份**展示版本。
 *
 * 键里不再带目标宽度：目标由 `displayTargetWidth()` 统一算出（基准宽 × 倍数），
 * 任何位置问同一张图都是同一个尺寸，所以「原图 + 设置」就足以定位唯一一份。
 */
const cache = new Map<string, CacheEntry>();

/**
 * 原图的 objectURL，按 src 去重。
 *
 * 不压缩的图（体积在阈值内、尺寸也合适）以前直接让 `<img>` 用原始 URL，于是同一张图
 * 要走两次请求：一次 `fetch` 量体积、一次 `<img>` 取图。把 fetch 到的 Blob 包成
 * objectURL 后只剩一次请求。
 *
 * 这里按 src 而不是按「src + 目标尺寸」建 URL：原图字节与尺寸无关，列表、详情、缩放
 * 后的重压都应该复用同一个 URL，**同一个图片资源只建一次**。
 *
 * 不释放：压缩/原图的 Blob 都是几 MB 量级，释放换来的只是重新解码与重新请求。
 */
const sourceUrls = new Map<string, string>();

function sourceUrlOf(src: string, blob: Blob) {
	const cached = sourceUrls.get(src);
	if (cached) {
		return cached;
	}
	const url = URL.createObjectURL(blob);
	sourceUrls.set(src, url);
	return url;
}

/**
 * 缓存键：原图 + 当前设置。
 *
 * 不带目标宽度：目标由 `displayTargetWidth()` 从倍数算出，同一档设置下就是唯一值。
 * 设置进键：改了倍数或阈值，旧结果必须失效重判。
 */
function cacheKey(src: string, minBytes: number, pixelRatio: number) {
	return `${src}|${minBytes}|${pixelRatio}`;
}

/**
 * 丢掉全部压好的展示版本。
 *
 * 设置改动后旧结果没有意义：不清掉的话，每一档倍数都会在内存里留一整份（每张几十到几百 KB）。
 * **只清引用、不调 `revokeObjectURL`**：可能还有 `<img>` 正显示着这些地址，撤销会让它立即变成
 * 加载失败；交还给 GC 是最安全的收尾。
 */
export function clearDisplayCache() {
	cache.clear();
}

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

function remember(key: string, promise: Promise<DisplayImage | null>) {
	const entry: CacheEntry = { promise, value: null };
	cache.set(key, entry);
	void promise.then((result) => {
		entry.value = result;
	});
	// 不做淘汰：几条到几百条 objectURL 只占几 MB，淘汰后的重新解码与重新请求更贵
	return promise;
}

/**
 * 已经就绪的那一份展示版本（同步、不触发处理）。
 *
 * 同一张图在列表与详情用的是同一个目标宽度（见 `displayTargetWidth()`），不存在
 * 「手上这份比容器需要的像素少」的情况；直接返回它，避免「明明有图还要闪一次占位」。
 */
export function peekDisplayImage(
	src: string,
	options: { pixelRatio?: number; minBytes?: number } = {},
): DisplayImage | null {
	if (!src) {
		return null;
	}
	const minBytes = options.minBytes ?? IMAGE_BUDGET.defaultMinBytes;
	const pixelRatio = options.pixelRatio ?? IMAGE_BUDGET.defaultPixelRatio;
	return cache.get(cacheKey(src, minBytes, pixelRatio))?.value ?? null;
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

/** 原图直出：包一层 objectURL，避免 `<img>` 再请求一次 */
function originalImage(src: string, source: Blob): DisplayImage {
	return {
		url: sourceUrlOf(src, source),
		bytes: source.size,
		originalBytes: source.size,
		compressed: false,
	};
}

async function runCompression(src: string, targetWidth: number, minBytes: number) {
	const response = await fetch(src, { credentials: 'include', cache: 'force-cache' });
	if (!response.ok) {
		return null;
	}
	const source = await response.blob();
	// 阈值以下的图不压：解码与重编码的成本换来的是质量损失
	if (source.size <= minBytes) {
		return originalImage(src, source);
	}
	const bitmap = await createImageBitmap(source);
	try {
		const plan = planImageCompression({
			bytes: source.size,
			naturalWidth: bitmap.width,
			naturalHeight: bitmap.height,
			targetWidth,
			minBytes,
		});
		if (!plan.needed) {
			// 尺寸也合适：直接用原图，但同样包成 objectURL
			return originalImage(src, source);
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
			return originalImage(src, source);
		}
		context.imageSmoothingEnabled = true;
		context.imageSmoothingQuality = 'high';
		context.drawImage(scaled, 0, 0, plan.width, plan.height);
		if (scaled !== bitmap) {
			scaled.close();
		}
		const blob = await toBlob(canvas, encodeType(), IMAGE_BUDGET.quality);
		// 画布交还给 GC：2048px 的 RGBA 画布是 16MB，留着就是白占内存
		canvas.width = 0;
		canvas.height = 0;
		if (!blob) {
			// 编码失败（极老的浏览器）：退回原图，画面不能空
			return originalImage(src, source);
		}
		return {
			url: URL.createObjectURL(blob),
			bytes: blob.size,
			originalBytes: source.size,
			compressed: true,
		};
	} finally {
		bitmap.close();
	}
}

/**
 * 取一张图的展示版本。
 *
 * 返回 `null` 只代表「拿不到可用字节」（跨域、404、fetch 抛错），调用方继续用原始 URL。
 * 体积在阈值以下、尺寸已经合适、编码失败这些情况都会返回**原图的 objectURL**，
 * 而不是 null——这样 `<img>` 不会为同一张图再发一次请求。
 *
 * 目标尺寸只由 `displayTargetWidth()` 决定（基准宽 × 倍数），与调用方容器无关；
 * 因此同一张原图在同一档设置下**只会有一份 blob**。列表点进详情、详情回列表都命中它。
 */
export function compressImageForDisplay(
	src: string,
	options: { pixelRatio?: number; minBytes?: number } = {},
): Promise<DisplayImage | null> {
	if (!src) {
		return Promise.resolve(null);
	}
	const minBytes = options.minBytes ?? IMAGE_BUDGET.defaultMinBytes;
	const pixelRatio = options.pixelRatio ?? IMAGE_BUDGET.defaultPixelRatio;
	const key = cacheKey(src, minBytes, pixelRatio);
	const cached = cache.get(key);
	if (cached) {
		return cached.promise;
	}
	const targetWidth = displayTargetWidth(pixelRatio);
	const promise = (async () => {
		await acquire();
		try {
			return await runCompression(src, targetWidth, minBytes);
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
