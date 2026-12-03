<template>
	<div class="episode-list">
		<el-scrollbar :max-height="maxHeight">
			<el-collapse v-model="activeSeason" accordion>
				<el-collapse-item v-for="season in seasons" :key="season.id" :name="season.id" :title="season.title">
					<div class="episodes-container">
						<button
							v-for="episode in season.episodes"
							:key="episode.episodeId"
							type="button"
							class="episode-item"
							:class="{ 'is-active': isActiveEpisode(episode) }"
							:aria-current="isActiveEpisode(episode) ? 'true' : undefined"
							@click.stop="selectEpisode(episode)"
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
					</div>
				</el-collapse-item>
			</el-collapse>
		</el-scrollbar>
	</div>
</template>

<script setup lang="ts">
import type { ComputedRef } from 'vue';
import type { PlaylistEntry } from '@/player/playlist';
import { groupPlaylist } from '@/player/playlist';
import { PLAYER_PLAYLIST } from '@/config/symbol';
import { usePlayerStore } from '@/stores/player';
import { usePlayerCommands } from '@/player/commands';

/**
 * 选集列表本体。
 *
 * 桌面与全屏小窗口用 popover、触屏全屏用右侧抽屉，两种容器里的内容完全一样，
 * 所以只写一份。容器只负责「怎么出现」，进度、当前集、切换动作都在这里。
 */
const emit = defineEmits<{
	/** 选中某一集；抽屉容器据此收起自己，popover 不需要处理 */
	(e: 'select'): void;
}>();

const props = withDefaults(
	defineProps<{
		maxHeight?: string;
	}>(),
	{
		maxHeight: '40vh',
	},
);

const playerStore = usePlayerStore();
const { switchEpisode } = usePlayerCommands();
const playlist = inject<ComputedRef<PlaylistEntry[]>>(PLAYER_PLAYLIST)!;
const seasons = computed(() => groupPlaylist(playlist.value));
const activeSeason = ref(playerStore.seasonId);

const maxHeight = computed(() => props.maxHeight);

/** 当前播放集只按 ID 比较，避免模板里重复写判断 */
function isActiveEpisode(episode: PlaylistEntry) {
	return playerStore.episodeId === episode.episodeId;
}

function selectEpisode(episode: PlaylistEntry) {
	switchEpisode(episode);
	emit('select');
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

/**
 * 深色折叠列表。
 *
 * 变量必须落在 `.el-collapse` 自己身上：Element Plus 在 `.el-collapse` 里定义了
 * 一批默认值（`--el-collapse-content-bg-color: var(--el-fill-color-blank)`），
 * 写在更上层的容器上会被它覆盖掉，表现为季标题是深色、集列表却是一块白底卡片。
 * `.el-collapse` 在子组件里，scoped 样式要经 `:deep()` 才够得着。
 */
.episode-list {
	:deep(.el-collapse) {
		--el-collapse-border-color: transparent;
		--el-collapse-header-bg-color: transparent;
		--el-collapse-content-bg-color: transparent;
		--el-collapse-header-text-color: #{map.get(token.$theme, 'l-8')};
		--el-collapse-content-text-color: #{map.get(token.$theme, 'l-8')};
		--el-collapse-header-height: 2em;
		--el-collapse-header-font-size: 0.875rem;
		--el-collapse-content-font-size: 0.75rem;
	}

	:deep(.el-collapse-item__header) {
		background-color: transparent;
	}

	:deep(.el-collapse-item__content) {
		padding: 0;

		&:not(:last-child) {
			padding-bottom: 1em;
		}
	}

	:deep(.el-collapse-item__title) {
		@include ellipsis;
		padding-right: 10px;
	}

	:deep(.el-icon) {
		font-size: inherit;
	}

	/**
	 * 展开箭头必须跟标题同字号。
	 *
	 * 弹层被 `:append-to` 挂进播放器内部（全屏时只有播放器子树可见），外面那层控制栏的
	 * `font-size: 1.5rem` 图标规则会顺着 DOM 命中这里，箭头被撑成 24px 的巨大箭头。
	 * 多一层父选择器提高特异性，不依赖样式注入顺序。
	 */
	:deep(.el-collapse-item__header .el-icon) {
		font-size: inherit;
		cursor: default;
		transform: none;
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
