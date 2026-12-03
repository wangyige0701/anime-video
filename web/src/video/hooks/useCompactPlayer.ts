import { computed } from 'vue';
import { useMobileWidth } from '@/utils/device';
import { usePlayerStore } from '@/stores/player';

/**
 * 「竖屏小窗口」：手机形态 **且** 不在全屏。
 *
 * 播放器在两种尺度下的能力完全不同，UI 该跟着分叉：
 * - 竖屏小窗口：宽度只有 300~430px，放不下标题、时间码与一整套按钮；
 * - 全屏（含手机横屏）：宽度够，按钮、标题、选集都该齐全。
 *
 * 判定不看 UA：手机横屏不全屏时宽度可能超过断点，按宽度判会自动给出完整工具栏，
 * 那是对的——宽度确实够了。设备形态交给 `useMobileWidth`，全屏状态交给 store。
 */
export function useCompactPlayer() {
	const isMobile = useMobileWidth();
	const store = usePlayerStore();
	return computed(() => isMobile.value && !store.isFullScreen);
}
