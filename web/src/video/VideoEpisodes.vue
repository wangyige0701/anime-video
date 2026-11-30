<template>
	<div class="video-episodes">
		<el-popover
			placement="top"
			effect="dark"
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
											:class="{ 'is-active': playerStore.episodeId === episode.episodeId }"
											:aria-current="
												playerStore.episodeId === episode.episodeId ? 'true' : undefined
											"
											@click.stop="switchEpisode(episode)"
										>
											<span class="episode-indicator">
												<el-icon
													v-if="playerStore.episodeId === episode.episodeId"
													size="0.875rem"
												>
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
import { canMoveBy, findPlaylistIndex, getRelativeEntry, groupPlaylist } from '@/player/playlist';
import { PLAYER_PLAYLIST } from '@/config/symbol';
import { usePlayerStore } from '@/stores/player';
import { KeyboardAction, useKeyboardAction } from '@/keyboard/action';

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
const playerStore = usePlayerStore();
const activeSeason = ref(playerStore.seasonId);
const playlist = inject<ComputedRef<PlaylistEntry[]>>(PLAYER_PLAYLIST)!;
const playlistSeasons = computed(() => groupPlaylist(playlist.value));
const currentEpisodeIndex = computed(() =>
	findPlaylistIndex(playlist.value, playerStore.seasonId, playerStore.episodeId),
);
const canPrev = computed(() => canMoveBy(playlist.value, currentEpisodeIndex.value, -1));
const canNext = computed(() => canMoveBy(playlist.value, currentEpisodeIndex.value, 1));

// 用 watch 同步「是否存在下一集」，避免在 computed 求值期间写 store（渲染期副作用）
watch(
	canNext,
	(value) => {
		playerStore.setCanPlayNextEpisode(value);
	},
	{ immediate: true },
);

watch(
	() => playerStore.seasonId,
	(seasonId) => {
		activeSeason.value = seasonId;
	},
	{ immediate: true, flush: 'sync' },
);

useKeyboardAction(KeyboardAction.Prev, prev);
useKeyboardAction(KeyboardAction.Next, next);

async function switchEpisode(episode: PlaylistEntry) {
	if (playerStore.seasonId === episode.seasonId && playerStore.episodeId === episode.episodeId) {
		return;
	}
	await playerStore.setVideo({
		seriesId: episode.seriesId,
		seriesTitle: episode.seriesTitle,
		seasonId: episode.seasonId,
		seasonTitle: episode.seasonTitle,
		episodeId: episode.episodeId,
		episodeTitle: episode.episodeTitle,
		videoPath: episode.videoPath,
	});
	playerStore.play();
}

async function prev() {
	const target = getRelativeEntry(playlist.value, currentEpisodeIndex.value, -1);
	if (target) {
		await switchEpisode(target);
	}
}

async function next() {
	const target = getRelativeEntry(playlist.value, currentEpisodeIndex.value, 1);
	if (target) {
		await switchEpisode(target);
	}
}

defineExpose({
	prev,
	next,
	get canPrev() {
		return canPrev.value;
	},
	get canNext() {
		return canNext.value;
	},
});
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use './common.scss' as *;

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
