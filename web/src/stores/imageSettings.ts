import { IMAGE_MIN_BYTES, IMAGE_SETTINGS_KEY, normalizeImageMinBytes } from '@/utils/imageSettings';
import { VideoInfoStorage } from '@/utils/videoInfoStorage';

/**
 * 图片压缩阈值（本机偏好）。
 *
 * 压缩在浏览器里发生，各设备屏幕与性能不同，所以和播放偏好一样存本机、不进服务端设置。
 * `App.vue` 在首屏数据请求之前初始化，保证第一次渲染就按用户设定的阈值判断。
 */
export const useImageSettingsStore = defineStore('imageSettings', () => {
	const minBytes = ref(IMAGE_MIN_BYTES.default);

	async function initialize() {
		try {
			minBytes.value = normalizeImageMinBytes(
				await VideoInfoStorage.get<number>(IMAGE_SETTINGS_KEY, IMAGE_MIN_BYTES.default),
			);
		} catch {
			// 存储引擎打不开时用默认值：一个偏好读不到不该挡住整个首屏
			minBytes.value = IMAGE_MIN_BYTES.default;
		}
	}

	function setMinBytes(value: number) {
		minBytes.value = normalizeImageMinBytes(value);
		void VideoInfoStorage.set(IMAGE_SETTINGS_KEY, minBytes.value);
	}

	return { minBytes, initialize, setMinBytes };
});
