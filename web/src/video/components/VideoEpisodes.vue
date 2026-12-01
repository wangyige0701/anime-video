<template>
	<div class="video-episodes">
		<el-popover
			placement="top"
			effect="dark"
			:trigger="popoverTrigger"
			:fallback-placements="['top']"
			:offset="25"
			:show-arrow="false"
			:show-after="300"
			:popper-options="popperOptions"
			:append-to="props.popoverContainer || 'body'"
			:width="250"
			:disabled="props.disabled"
		>
			<template #reference>
				<span class="episodes-title">选集</span>
			</template>

			<div class="episodes-list">
				<el-scrollbar :max-height="playerStore.isFullScreen ? '60vh' : '40vh'">
					<el-collapse accordion v-model="activeSeason">
						<template v-for="season in playlistSeasons" :key="season.id">
							<el-collapse-item :name="season.id" :title="season.title">
								<div class="episodes-container">
									<template v-for="episode in season.episodes" :key="episode.episodeId">
										<button
											type="button"
											class="episode-item"
											:class="{ 'is-active': isActiveEpisode(episode) }"
											:aria-current="isActiveEpisode(episode) ? 'true' : undefined"
											@click.stop="switchEpisode(episode)"
										>
											<span class="episode-indicator">
												<el-icon v-if="isActiveEpisode(episode)" size="0.875rem">
													<EpisodePlayingIcon :is-playing="playerStore.isPlaying" />
												</el-icon>
											</span>
											<span class="episode-title" :title="episode.episodeTitle">
												{{ episode.episodeTitle }}
											</span>
										</button>
									</template>
								</div>
							</el-collapse-item>
						</template>
					</el-collapse>
				</el-scrollbar>
			</div>
		</el-popover>
	</div>
</template>

<script setup lang="ts">
import type { ComputedRef } from 'vue';
import type { PlaylistEntry } from '@/player/playlist';
import { groupPlaylist } from '@/player/playlist';
import { PLAYER_PLAYLIST } from '@/config/symbol';
import { usePlayerStore } from '@/stores/player';
import { usePlayerCommands } from '@/player/commands';
import { useCoarsePointer } from '@/utils/pointer';

const props = withDefaults(
	defineProps<{
		popoverContainer?: HTMLElement | null;
		disabled?: boolean;
	}>(),
	{
		disabled: false,
	},
);

const popperOptions = { strategy: 'fixed' as const };
/**
 * 触屏改点击触发。
 *
 * Element Plus 默认 `hover`，而触屏不会产生 hover，面板等于打不开；
 * 判定用「有没有悬停能力」而不是宽度，横屏全屏（812px）同样需要点击。
 */
const popoverTrigger = computed(() => (useCoarsePointer().value ? 'click' : 'hover'));
const playerStore = usePlayerStore();
const { switchEpisode } = usePlayerCommands();
const activeSeason = ref(playerStore.seasonId);
const playlist = inject<ComputedRef<PlaylistEntry[]>>(PLAYER_PLAYLIST)!;
const playlistSeasons = computed(() => groupPlaylist(playlist.value));

/** 当前播放集只按 ID 比较，避免模板里重复写判断 */
function isActiveEpisode(episode: PlaylistEntry) {
	return playerStore.episodeId === episode.episodeId;
}

/** 播放器内切集后同步展开所在季；`flush: 'sync'` 保证与集选中态同时更新 */
watch(
	() => playerStore.seasonId,
	(seasonId) => {
		activeSeason.value = seasonId;
	},
	{ immediate: true, flush: 'sync' },
);
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/video/common.scss' as *;

.video-episodes {
	line-height: 1;
}

.episodes-title {
	@include video-controller-reference;
}

.episodes-list {
	@include video-collapse;
	:deep(.el-scrollbar__wrap) {
		padding-left: 0;
	}
}

.episodes-container {
	display: flex;
	flex-direction: column;
	.episode-item {
		@include video-collapse-btn('episode');
	}
}
</style>
