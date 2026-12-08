import type { Hls } from '~hls/hls.node';
import crypto from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ParallelTask } from '@wang-yige/utils';
import { createLogger, type LogLevel } from '~server/middlewares/logger';

const require = createRequire(import.meta.url);
const HlsConstructor = (require('~hls/hls.node') as { Hls: typeof Hls }).Hls;
const HLS = __APP_CONFIG__.hls;

HlsConstructor.configure({
	globalSegmentConcurrency: HLS.globalSegmentConcurrency,
});

/**
 * 接入缓存管理 Hls 实例
 */
export class HlsManage {
	/** 缓存所有 HlsManage 实例 */
	private static hlsBucket = new Map<string, HlsManage>();

	public static getHlsManage(inputPath: string) {
		return new HlsManage(inputPath);
	}

	/** 路径 → 缓存键。规范化必须与构造函数完全一致，否则「清理」会清到另一个实例。 */
	private static hashOf(inputPath: string) {
		return crypto.createHash('sha256').update(path.normalize(inputPath)).digest('hex');
	}

	/**
	 * 立即丢弃某个路径的 Hls 实例。
	 *
	 * 换源之后旧文件已经不在原路径上，实例里缓存的分片与 m3u8 都是旧内容；
	 * 只靠 5 分钟的闲置 GC 会让播放器在换源后继续放旧片。实例不存在时返回 false。
	 */
	public static drop(inputPath: string) {
		const hashPath = HlsManage.hashOf(inputPath);
		const instance = HlsManage.hlsBucket.get(hashPath);
		if (!instance) {
			return false;
		}
		HlsManage.hlsBucket.delete(hashPath);
		instance.destroy();
		return true;
	}

	/** 缓存单个 Hls 实例中已生成的分片 */
	private cache!: Array<Promise<Buffer> | undefined>;
	/** 按索引缓存已生成或正在生成的预览图 */
	private imageCache!: Array<Promise<Buffer> | undefined>;
	/** 并行任务队列 */
	private task = new ParallelTask(5);
	/** 缓存单个 Hls 实例中已生成的分片的清除定时器 */
	private waitToClear = new Map<number, NodeJS.Timeout>();
	/** 预览图缓存清除定时器 */
	private imageWaitToClear = new Map<number, NodeJS.Timeout>();
	/** Hls 实例 */
	private hls!: Hls;
	/** Hls 实例分片数量 */
	private size = 0;
	/** Hls 实例输入路径 hash 值 */
	private hashPath!: string;
	private inputPath!: string;
	private hlsLogger!: ReturnType<typeof createLogger>;
	/** Hls 实例清除的定时器 */
	private gcTimeout: NodeJS.Timeout | null = null;
	/** 当前正在生成的分片索引 */
	private currentIndex = 0;
	/** 清除缓存的分片索引最大范围 */
	private clearMaxRange = 50;
	/** 并行任务执行数量 */
	private runCount = 5;
	/** Hls 实例清除延迟时间 */
	private destroyDelay = 60 * 1000 * 5;
	private destroyTsDelay = 30 * 1000 * 5;
	private destroyImageDelay = 60 * 1000 * 30;

	constructor(inputPath: string) {
		const hashPath = HlsManage.hashOf(inputPath);
		// 如果缓存中已存在该 Hls 实例，则直接返回并重置清除定时器
		if (HlsManage.hlsBucket.has(hashPath)) {
			const hls = HlsManage.hlsBucket.get(hashPath)!;
			hls.resetGc();
			return hls;
		}
		HlsManage.hlsBucket.set(hashPath, this);

		this.inputPath = inputPath;
		this.hashPath = hashPath;
		this.hlsLogger = createLogger({ component: 'hls', hlsId: hashPath });

		this.getHls();
		this.size = this.getHls().size();
		this.cache = new Array(this.size);
		this.imageCache = new Array(this.size);
		this.hlsLogger.info({ segmentCount: this.size }, 'HLS instance created');
	}

	private getHls(): Hls {
		if (!this.hls) {
			this.hls = new HlsConstructor(this.inputPath, {
				contextPoolSize: HLS.contextPoolSize,
				segmentMinDuration: HLS.segmentMinDuration,
				mediaM3u8Name: HLS.mediaM3u8Name,
				subtitleM3u8Name: HLS.subtitleM3u8Name,
				imageM3u8Name: HLS.imageM3u8Name,
				imageMaxConcurrency: HLS.imageMaxConcurrency,
				imageOutputWidth: HLS.imageOutputWidth,
				imageOutputHeight: HLS.imageOutputHeight,
				imageMaxSegmentBytes: HLS.imageMaxSegmentBytes,
				imageMaxJpegBytes: HLS.imageMaxJpegBytes,
				imageMaxCacheBytes: HLS.imageMaxCacheBytes,
				onLog: (level, msg) => {
					this.log(level, msg, 'hls-native');
				},
			});
		}
		return this.hls;
	}

	private log(level: LogLevel, msg: string, source = 'hls-manager') {
		this.hlsLogger[level]({ source }, msg);
	}

	public master() {
		return this.getHls().master();
	}

	public media_m3u8() {
		this.resetGc();
		return this.getHls().media_m3u8();
	}

	public async ts(index: number) {
		if (index < 0 || index >= this.size) {
			return void 0 as unknown as Buffer;
		}

		this.currentIndex = index;

		this.resetGc();
		this.resetTsCacheClear();

		if (this.cache[index]) {
			this.log('debug', `从缓存中获取 ${index} 分片`);
			// 向后检索两个分片，如果有一个没有缓存，则开始预加载
			for (let i = index + 1; i < this.size && i <= index + 2; i++) {
				if (this.cache[i]) {
					continue;
				}
				this.log('debug', `开始预加载 ${i} 后的分片`);
				this.preloadTs(i);
				break;
			}
			return await this.cache[index];
		}

		const ts = this.getHls().ts(index);
		this.log('debug', `生成 ${index} 分片`);

		this.preloadTs(index + 1);

		this.setTsCache(index, ts);
		const buffer = await ts;

		return buffer;
	}

	public subtitle_m3u8(streamIndex: number) {
		return this.getHls().subtitle_m3u8(streamIndex);
	}

	public subtitle(streamIndex: number, index: number) {
		return this.getHls().subtitle(streamIndex, index);
	}

	public image_m3u8() {
		this.resetGc();
		return this.getHls().image_m3u8();
	}

	public image_init() {
		this.resetGc();
		return this.getHls().image_init();
	}

	public image(index: number) {
		if (index < 0 || index >= this.size) {
			return void 0 as unknown as Promise<Buffer>;
		}
		this.resetGc();

		const cached = this.imageCache[index];
		if (cached) {
			this.log('debug', `从缓存中获取 ${index} 预览图`);
			this.resetImageCacheClear(index);
			return cached;
		}

		const image = this.getHls().image(index);
		this.imageCache[index] = image;
		this.resetImageCacheClear(index);
		this.log('debug', `生成 ${index} 预览图`);
		image.catch(() => {
			// 失败结果不进入缓存，后续请求可以重新生成。
			if (this.imageCache[index] === image) {
				this.clearImageCache(index);
			}
		});
		return image;
	}

	private resetImageCacheClear(index: number) {
		const waitTime = this.imageWaitToClear.get(index);
		if (waitTime) {
			clearTimeout(waitTime);
		}
		this.imageWaitToClear.set(index, setTimeout(this.clearImageCache.bind(this, index), this.destroyImageDelay));
	}

	private clearImageCache(index: number) {
		const waitTime = this.imageWaitToClear.get(index);
		if (waitTime) {
			clearTimeout(waitTime);
		}
		this.imageWaitToClear.delete(index);
		this.imageCache[index] = void 0;
		this.log('debug', `清除 ${index} 预览图缓存`);
	}

	private preloadTs(index: number) {
		for (let i = index; i < this.size && i < index + this.runCount; i++) {
			this.task.add(async (index) => {
				if (index < 0 || index >= this.size) {
					return;
				}
				if (this.cache[index]) {
					return;
				}
				// hls 实例不存在时，跳过预加载行为
				if (!this.hls) {
					return;
				}
				const ts = this.getHls().ts(index);
				this.setTsCache(index, ts);
				await ts;
				this.log('debug', `生成 ${index} 分片`);
			}, i);
		}
	}

	/**
	 * 设置分片缓存
	 * @param index 分片索引
	 * @param buffer 分片数据
	 */
	private setTsCache(index: number, ts: Promise<Buffer>) {
		this.cache[index] = ts;
	}

	/**
	 * 重置分片缓存移除定时器
	 * - 清除当前播放索引之后的所有索引的定时器
	 * - 对当前索引之前的所有未定时的分片设置定时器
	 */
	private resetTsCacheClear() {
		this.waitToClear.forEach((waitTime, i) => {
			if (i >= this.currentIndex && i <= this.currentIndex + this.clearMaxRange) {
				this.log('debug', `清除 ${i} 分片缓存定时器`);
				waitTime && clearTimeout(waitTime);
				this.waitToClear.delete(i);
			}
		});
		// 重新计算需要清除缓存的分片索引
		this.cache.forEach((buffer, i) => {
			if (
				!buffer ||
				(i >= this.currentIndex && i <= this.currentIndex + this.clearMaxRange) ||
				this.waitToClear.has(i)
			) {
				return;
			}
			this.log('debug', `设置 ${i} 分片缓存定时器`);
			this.waitToClear.set(i, setTimeout(this.clearTsCache.bind(this, i), this.destroyTsDelay));
		});
	}

	/**
	 * 清除指定分片缓存
	 * @param index 分片索引
	 */
	private clearTsCache(index: number) {
		this.waitToClear.delete(index);
		if (index >= this.currentIndex && index <= this.currentIndex + this.clearMaxRange) {
			this.log('debug', `${index} 分片缓存在当前播放序列之后，无需清除`);
			return;
		}
		this.log('debug', `清除 ${index} 分片缓存`);
		this.cache[index] = void 0;
	}

	/**
	 * 清除 Hls 实例缓存
	 */
	private gc() {
		this.gcTimeout = setTimeout(() => {
			this.log('info', `清除实例缓存`);
			this.destroy();
		}, this.destroyDelay);
	}

	/**
	 * 立刻销毁原生实例与全部缓存。
	 *
	 * `gc()` 与换源清理共用这一处：两边的清理项目必须完全一致，否则「提前清」会留下
	 * 没被销毁的原生实例或定时器。
	 */
	private destroy() {
		if (this.gcTimeout) {
			clearTimeout(this.gcTimeout);
			this.gcTimeout = null;
		}
		if (this.hls) {
			this.hls.destroy();
		}
		this.hls = null as unknown as Hls;

		this.cache = new Array(this.size);
		this.waitToClear.forEach((timer) => clearTimeout(timer));
		this.waitToClear.clear();
		this.imageWaitToClear.forEach(clearTimeout);
		this.imageWaitToClear.clear();
		this.imageCache = new Array(this.size);
		HlsManage.hlsBucket.delete(this.hashPath);
	}

	/**
	 * 重置 Hls 实例清除定时器
	 */
	public resetGc() {
		if (this.gcTimeout) {
			clearTimeout(this.gcTimeout);
		}
		this.gc();
	}
}
