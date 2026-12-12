import {
	IMAGE_MIN_BYTES,
	IMAGE_PIXEL_RATIO,
	IMAGE_PIXEL_RATIO_KEY,
	IMAGE_SETTINGS_KEY,
	normalizeImageMinBytes,
	normalizeImagePixelRatio,
} from '@/utils/imageSettings';
import { clearDisplayCache } from '@/utils/imageCompress';
import { VideoInfoStorage } from '@/utils/videoInfoStorage';

/**
 * 图片压缩偏好（本机）。
 *
 * 两项：体积阈值（超过才压）与清晰度倍数（目标宽度 = 海报基准宽 × 倍数）。
 * 压缩在浏览器里发生，各设备屏幕与性能不同，所以和播放偏好一样存本机、不进服务端设置。
 * `App.vue` 在首屏数据请求之前初始化，保证第一次渲染就按用户设定的值判断。
 *
 * `revision` 是「设置已变」的信号：缓存按它失效（`clearDisplayCache`），
 * 已挂在页面上的图片（首页被 keep-alive 缓存）据此重新压缩——否则改完设置要刷新才生效。
 */
export const useImageSettingsStore = defineStore('imageSettings', () => {
	const minBytes = ref<number>(IMAGE_MIN_BYTES.default);
	const pixelRatio = ref<number>(IMAGE_PIXEL_RATIO.default);
	/** 每次实际改动 +1；初始化不算改动 */
	const revision = ref(0);

	async function initialize() {
		try {
			minBytes.value = normalizeImageMinBytes(
				await VideoInfoStorage.get<number>(IMAGE_SETTINGS_KEY, IMAGE_MIN_BYTES.default),
			);
			pixelRatio.value = normalizeImagePixelRatio(
				await VideoInfoStorage.get<number>(IMAGE_PIXEL_RATIO_KEY, IMAGE_PIXEL_RATIO.default),
			);
		} catch {
			// 存储引擎打不开时用默认值：一个偏好读不到不该挡住整个首屏
			minBytes.value = IMAGE_MIN_BYTES.default;
			pixelRatio.value = IMAGE_PIXEL_RATIO.default;
		}
	}

	/**
	 * 设置改了就丢掉压好的结果。
	 *
	 * 不丢的话，每换一档倍数都会在内存里留下一整份旧结果（每张几十到几百 KB），
	 * 而它们已经不可能再被命中（缓存键带设置）。
	 */
	function commit() {
		revision.value += 1;
		clearDisplayCache();
	}

	function setMinBytes(value: number) {
		const next = normalizeImageMinBytes(value);
		if (next === minBytes.value) {
			return;
		}
		minBytes.value = next;
		void VideoInfoStorage.set(IMAGE_SETTINGS_KEY, minBytes.value);
		commit();
	}

	function setPixelRatio(value: number) {
		const next = normalizeImagePixelRatio(value);
		if (next === pixelRatio.value) {
			return;
		}
		pixelRatio.value = next;
		void VideoInfoStorage.set(IMAGE_PIXEL_RATIO_KEY, pixelRatio.value);
		commit();
	}

	return { minBytes, pixelRatio, revision, initialize, setMinBytes, setPixelRatio };
});
