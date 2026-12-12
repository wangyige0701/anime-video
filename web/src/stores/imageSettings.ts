import {
	IMAGE_MIN_BYTES,
	IMAGE_PIXEL_RATIO,
	IMAGE_PIXEL_RATIO_KEY,
	IMAGE_SETTINGS_KEY,
	normalizeImageMinBytes,
	normalizeImagePixelRatio,
} from '@/utils/imageSettings';
import { VideoInfoStorage } from '@/utils/videoInfoStorage';

/**
 * 图片压缩偏好（本机）。
 *
 * 两项：体积阈值（超过才压）与清晰度倍数（目标宽度 = 显示宽度 × 倍数）。
 * 压缩在浏览器里发生，各设备屏幕与性能不同，所以和播放偏好一样存本机、不进服务端设置。
 * `App.vue` 在首屏数据请求之前初始化，保证第一次渲染就按用户设定的值判断。
 */
export const useImageSettingsStore = defineStore('imageSettings', () => {
	const minBytes = ref<number>(IMAGE_MIN_BYTES.default);
	const pixelRatio = ref<number>(IMAGE_PIXEL_RATIO.default);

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

	function setMinBytes(value: number) {
		minBytes.value = normalizeImageMinBytes(value);
		void VideoInfoStorage.set(IMAGE_SETTINGS_KEY, minBytes.value);
	}

	function setPixelRatio(value: number) {
		pixelRatio.value = normalizeImagePixelRatio(value);
		void VideoInfoStorage.set(IMAGE_PIXEL_RATIO_KEY, pixelRatio.value);
	}

	return { minBytes, pixelRatio, initialize, setMinBytes, setPixelRatio };
});
