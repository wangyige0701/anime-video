<template>
	<el-collapse-item ref="rootRef" :name="props.season.id" class="season" :class="{ 'is-stuck': status.isStuck }">
		<template #title>
			<div class="season-title" @click="stopEditClick">
				<!-- 拖拽季顺序的手柄，独立拦截点击避免触发折叠面板的展开/收起 -->
				<el-icon v-if="editable && props.sortable" class="season-handle" :size="16" @click.stop>
					<Rank />
				</el-icon>
				<TextEditor
					class="season-name"
					:value="props.season.title"
					:loading="props.season.titleRef"
					:disabled="!editable"
					:show-edit-icon="editable"
					@blur="updateSeasonTitle"
				/>
				<span class="count">
					（共 {{ totalCount }} 集<template v-if="hasSlots"
						>，待补 {{ props.season.slots.length }} 集</template
					>）
				</span>
				<!--
					季资料缺失提示：季节点自己没配简介 / 日期 / 类型 / 状态里的任何一项。
					这类季在顶部主季切换里也不会出现——列出来等于给一个切过去毫无变化的假选项。
					同步 Bangumi 或手填任一字段后，这条提示自动消失。
				-->
				<el-tooltip
					v-if="profileMissing"
					content="这一季还没有自己的简介、日期、类型或状态；同步 Bangumi 或手动填写后消失。"
					placement="bottom"
					:show-after="300"
					:hide-after="0"
					:enterable="false"
				>
					<span class="missing-profile">未同步季信息</span>
				</el-tooltip>
				<!-- 合并后的系列里，季可能来自不同目录，标出来源才分得清 -->
				<span v-if="props.groupTitle" class="group">{{ props.groupTitle }}</span>
				<!-- 新增是写操作，与标题编辑、集类型标记同一档：手机与只读设备不提供 -->
				<el-tooltip
					v-if="desktopEditable"
					content="给这一季新增视频"
					placement="bottom"
					:show-after="300"
					:hide-after="0"
					:enterable="false"
					:disabled="status.menuOpen"
				>
					<el-dropdown
						class="ingest-entry"
						trigger="click"
						placement="bottom-end"
						@command="runIngestCommand"
						@visible-change="setMenuOpen"
						@click.stop
					>
						<button class="upload-entry" type="button" @click.stop>
							<el-icon :size="14"><Upload /></el-icon>
							<span>新增</span>
						</button>
						<template #dropdown>
							<el-dropdown-menu>
								<el-dropdown-item command="upload">上传本地文件</el-dropdown-item>
								<el-dropdown-item command="network">从网络获取（蜜柑）</el-dropdown-item>
								<!--
									只在绑定了条目时提供：集数只能来自 Bangumi 剧集，不许按集数估算。
									新建季时服务端已经自动补过一次，这里是「之后才发现缺集」的补救入口。
								-->
								<el-dropdown-item v-if="props.season.subjectIds.length" command="slots" divided>
									按 Bangumi 补齐集数
								</el-dropdown-item>
							</el-dropdown-menu>
						</template>
					</el-dropdown>
				</el-tooltip>
			</div>
		</template>
		<div class="episode-panel" v-loading="status.sorting">
			<div ref="episodesRef" class="episodes">
				<div
					v-for="(row, index) in rows"
					:key="seasonRowKey(row)"
					class="episode"
					:class="{
						active: row.kind === 'episode' && props.activeEpisodeId === row.episode.id,
						'episode--slot': row.kind === 'slot',
					}"
					@pointerdown.capture="markEditingPointer"
					@click.capture="clearEditingPointerAfterClick"
					@click.stop="playRow(row)"
				>
					<span class="index">
						<!--
							手柄独立拦截点击，避免拖动结束时误触发播放。
							有占位时不给手柄：行里混着两类节点，拖拽的下标与集数组对不上。
						-->
						<el-icon
							v-if="editable && !hasSlots && row.kind === 'episode'"
							class="drag-handle"
							:size="16"
							@click.stop
						>
							<Rank />
						</el-icon>
						<template v-if="row.kind === 'episode' && editingNumberId === row.episode.id">
							<el-input
								v-model="numberDraft"
								class="number-input"
								size="small"
								placeholder="不设集号"
								@click.stop
								@keydown.enter.prevent="saveEpisodeNumber(row.episode)"
								@keydown.esc.prevent="cancelNumberEdit"
								@blur="saveEpisodeNumber(row.episode)"
							/>
						</template>
						<el-tooltip
							v-else-if="row.kind === 'episode' && editable"
							content="编辑集数数字；清空后只显示季内序号，合并集的区间也会一并清掉"
							:show-after="300"
							:hide-after="0"
							:enterable="false"
						>
							<button
								class="number-button"
								:class="{ 'number-button--index': isUndefined(row.episode.episodeNumber) }"
								type="button"
								@click.stop="beginNumberEdit(row.episode)"
							>
								{{ rowNumberLabel(row) }}
							</button>
						</el-tooltip>
						<span
							v-else
							:class="{
								'number-index': row.kind === 'episode' && isUndefined(row.episode.episodeNumber),
							}"
						>
							{{ rowNumberLabel(row) }}</span
						>
						<!--
							空集占位：Bangumi 里存在、本地还没有文件的集。
							「待补」是状态而不是按钮：可点的只有右侧添加与删除。
						-->
						<span v-if="row.kind === 'slot'" class="slot-tag">待补</span>
						<!--
							集类型标记：正片只露「+ 标记」的虚线提示，已标记时常驻。
							点击打开选择面板：特别篇 / OVA / OAD、自定义输入与取消设置。
							集类型标记是写操作，手机与只读设备不提供。
						-->
						<el-popover
							v-if="row.kind === 'episode' && editable"
							:visible="kindEditingId === row.episode.id"
							trigger="click"
							placement="top-start"
							:width="240"
							popper-class="episode-kind-popper"
							@update:visible="setKindOpen(row.episode, $event)"
						>
							<template #reference>
								<span
									class="kind"
									:class="{
										'kind--marked': isMarkedKind(row.episode.kind),
										'kind--busy': row.episode.kindRef,
									}"
									:title="
										kindButtonLabel(row.episode.kind) === '+ 标记'
											? '设置集类型标记'
											: '修改集类型标记'
									"
									@click.stop
								>
									{{ kindButtonLabel(row.episode.kind) }}
								</span>
							</template>
							<div
								class="kind-panel"
								role="group"
								aria-label="集类型标记"
								@click.stop
								@keydown.esc.stop="closeKindMenu"
							>
								<p class="kind-panel__title">集类型标记</p>
								<div class="kind-panel__options">
									<button
										v-for="option in episodeKinds"
										:key="option.value"
										type="button"
										class="kind-option"
										:class="{ 'is-active': normalizedKind(row.episode.kind) === option.value }"
										:aria-pressed="normalizedKind(row.episode.kind) === option.value"
										:disabled="row.episode.kindRef"
										@click="setEpisodeKind(row.episode, option.value)"
									>
										{{ option.label }}
									</button>
								</div>
								<div class="kind-panel__custom">
									<input
										v-model="kindDraft"
										type="text"
										aria-label="自定义集类型标记"
										autocomplete="off"
										:maxlength="EPISODE_KIND_MAX_LENGTH"
										placeholder="自定义标记"
										:disabled="row.episode.kindRef"
										@keydown.enter.prevent="applyCustomKind(row.episode)"
									/>
									<button
										type="button"
										class="kind-panel__apply"
										:disabled="row.episode.kindRef || customKindValue === EPISODE_KIND_MAIN"
										@click="applyCustomKind(row.episode)"
									>
										设置
									</button>
								</div>
								<button
									v-if="normalizedKind(row.episode.kind) !== 'main'"
									type="button"
									class="kind-panel__clear"
									:disabled="row.episode.kindRef"
									@click="setEpisodeKind(row.episode, 'main')"
								>
									取消设置
								</button>
							</div>
						</el-popover>
						<!--
							最后观看标记跟在集类型标签之后：类型标签是常驻的，
							绝对定位到卡片右上角会和「特别篇」重叠。
						-->
						<el-tooltip
							v-if="row.kind === 'episode' && row.episode.id === props.lastEpisodeId"
							content="最后观看"
							placement="top"
							:show-after="300"
							:hide-after="0"
							:enterable="false"
						>
							<el-icon class="last-episode" :class="{ 'push-right': !editable }" size="1.5rem">
								<LastViewedIcon />
							</el-icon>
						</el-tooltip>
						<!--
							占位的动作：补文件的两条路径与「删掉这条占位」收在一个菜单里，
							不额外占用行内的横向空间。
						-->
						<el-tooltip
							v-if="row.kind === 'slot' && desktopEditable"
							content="给这一集补文件"
							placement="top"
							:show-after="300"
							:hide-after="0"
							:enterable="false"
							:disabled="status.menuOpen"
						>
							<el-dropdown
								class="episode-more slot-actions"
								trigger="click"
								placement="bottom-end"
								@command="runSlotCommand($event, row.slot)"
								@visible-change="setMenuOpen"
								@click.stop
							>
								<button class="more" type="button" aria-label="给这一集补文件" @click.stop>
									<el-icon :size="14"><Plus /></el-icon>
								</button>
								<template #dropdown>
									<el-dropdown-menu>
										<el-dropdown-item command="upload">上传本地文件</el-dropdown-item>
										<el-dropdown-item command="network">从蜜柑获取</el-dropdown-item>
										<el-dropdown-item command="remove" divided>删除这条占位</el-dropdown-item>
									</el-dropdown-menu>
								</template>
							</el-dropdown>
						</el-tooltip>
						<!--
							更多操作：更换片源这类「改动这一集」的动作都收在这里，
							P9 的「复制磁力 / 交给下载器」也挂同一个菜单，不再往集号行堆按钮。
							入口提示用原生 title：图标按钮的说明一句话就够，不需要挂 tooltip 浮层。
						-->
						<el-dropdown
							v-if="row.kind === 'episode' && editable"
							class="episode-more"
							trigger="click"
							placement="bottom-end"
							@command="runEpisodeCommand($event, row.episode)"
							@visible-change="setMenuOpen"
							@click.stop
						>
							<button class="more" type="button" title="更多操作" aria-label="更多操作" @click.stop>
								<el-icon :size="14"><MoreFilled /></el-icon>
							</button>
							<template #dropdown>
								<el-dropdown-menu>
									<el-dropdown-item command="replace">更换片源（上传文件）</el-dropdown-item>
									<!--
										迅雷这类外部下载器下完的文件只会「多出一集」：
										这个入口直接把它指定成这一集的片源，不必再上传一遍
									-->
									<el-dropdown-item command="replace-local">用本季已有文件换源</el-dropdown-item>
									<el-dropdown-item command="replace-network">从蜜柑更换片源</el-dropdown-item>
								</el-dropdown-menu>
							</template>
						</el-dropdown>
					</span>
					<div v-if="row.kind === 'episode'" class="episode-title" @click="stopEditClick">
						<TextEditor
							:value="row.episode.title"
							:loading="row.episode.titleRef"
							:disabled="!editable"
							:show-edit-icon="editable"
							@update:editing="setTitleEditing(row.episode.id, $event)"
							@blur="updateEpisodeTitle(row.episode, $event)"
						/>
					</div>
					<!-- 占位没有文件可编辑标题：标题来自 Bangumi，等文件落位后才会变成集 -->
					<div v-else class="episode-title slot-title" :title="slotTitleOf(row.slot)">
						{{ slotTitleOf(row.slot) }}
					</div>
				</div>
			</div>
		</div>
	</el-collapse-item>
</template>

<script setup lang="ts">
import { isUndefined } from '@wang-yige/utils';
import { updateEpisodeNumber as saveEpisodeNumberRequest } from '@/api/episode';
import { formatEpisodeRange } from '~shared/episode-number';
import {
	EPISODE_KIND_MAIN,
	EPISODE_KIND_MAX_LENGTH,
	episodeKindLabel,
	episodeKinds,
	normalizeEpisodeKind,
} from '~shared/episode-kind';
import type { EpisodeKind } from '~shared/episode-kind';
import type { SeasonSlot } from '~types/videos';
import type { Episode } from '@/data/episode';
import type { Season } from '@/data/season';
import { MoreFilled, Plus, Rank, Upload } from '@element-plus/icons-vue';
import type { FinalizeVideoResult, ReplaceVideoInfo } from '@/@types/upload';
import type { DownloadTaskView } from '@/api/download';
import UploadVideoDialog from '@/components/library/UploadVideoDialog.vue';
import ReplaceSourceDialog from '@/components/library/ReplaceSourceDialog.vue';
import SourceSearchDrawer from '@/components/library/SourceSearchDrawer.vue';
import { openDialog } from '@/utils/dialog';
import { confirmDialog } from '@/utils/dialog/confirm';
import { openDrawer } from '@/utils/drawer';
import { useCompactLayout } from '@/utils/device';
import { useEditable } from '@/utils/permission';
import {
	buildSeasonRows,
	canPlaySeasonRow,
	fileNameOf,
	seasonRowKey,
	slotTitleOf,
	type SeasonRow,
} from '@/utils/seasonTimeline';
import { isMainSeasonSelectable } from '@/utils/seasonProfile';
import { deleteSeasonSlot, syncSeasonSlots } from '@/api/season';
import { replaceEpisodeFromSeasonFile } from '@/api/episode';
import { ElMessage } from 'element-plus';
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, triggerRef } from 'vue';
import { useDraggable } from 'vue-draggable-plus';

const props = withDefaults(
	defineProps<{
		season: Season;
		activeEpisodeId?: string;
		lastEpisodeId?: string;
		/** 来源系列标题，仅在合并后的系列里传入 */
		groupTitle?: string;
		/** 是否允许拖拽调整季顺序；季详情页只有一季，没有顺序可调 */
		sortable?: boolean;
	}>(),
	{
		activeEpisodeId: '',
		lastEpisodeId: '',
		groupTitle: '',
		sortable: true,
	},
);
/** 标题编辑、集类型标记都是写操作，手机与只读设备上只读 */
const editable = useEditable();

/**
 * 「写入口」在桌面端的可见性：季标题行的「新增」与集占位的「补文件」共用。
 *
 * 比 `editable` 再严一档：**手机上连按钮都不渲染**（用户明确要求，上传/占位只做电脑端）。
 * `useEditable()` 只回答「是不是电脑 + 有没有管理权限」，UA 可以被定制、平板也可能报桌面 UA，
 * 所以再叠一层版面/指针判定（窄屏或 `hover: none` 都算移动端形态）。
 *
 * 手机上不渲染不只是「点不动」：这两个按钮都在季标题行内，占着位置会让标题被挤成两行
 * （「新增」+「共 N 集」换行），关掉之后标题行自然回到单行。
 * 服务端仍以 `localOnly` 为最终裁判，这里只是不给入口。
 */
const desktopEditable = computed(() => editable.value && !useCompactLayout().value);

/**
 * 下拉菜单是否展开。
 *
 * 「新增」「补文件」两个动作入口包了 `el-tooltip`。**tooltip 必须在
 * `el-dropdown` 外层**：Dropdown 的默认插槽会被 `ElOnlyChild` 收成唯一触发器，
 * 里面再塞 tooltip（根是 Fragment）就拿不到触发元素、点击也失效。菜单展开时禁用
 * tooltip，否则提示会浮在菜单上方；集卡片的「更多操作」是图标按钮，只挂原生 `title`。
 */

const emit = defineEmits<{
	(e: 'play', episode: Episode): void;
	/** 上传成功：详情页需要重取系列（新集是扫描出来的，本地数组不会自己长） */
	(e: 'uploaded', result: FinalizeVideoResult): void;
	/** 换源成功：新集换了 id，详情页要重取系列并应用 id 映射 */
	(e: 'replaced', info: ReplaceVideoInfo): void;
	/** 下载任务入库：详情页重取系列；换源时带回的 id 映射由详情页应用 */
	(e: 'download-placed', task: DownloadTaskView): void;
	/** 占位被填上文件：新集是扫描出来的，详情页要重取系列 */
	(e: 'slot-filled', result: FinalizeVideoResult): void;
}>();

/**
 * 上传视频到这一季。
 *
 * 目标季由这里给死（不提供「换个目录」）：上传的语义是「给这一季补一集」，
 * 能选目录就变成另一个功能，还要重新走一遍路径授权。成功后由详情页重取系列。
 */
async function uploadVideo(slot?: SeasonSlot) {
	const result = await openDialog<FinalizeVideoResult>({
		component: UploadVideoDialog,
		title: slot ? `补第 ${slot.number} 集` : '上传视频',
		dialogProps: { width: '560px', closeOnClickModal: false },
		componentProps: {
			seasonId: props.season.id,
			seasonTitle: props.season.title,
			// 带占位时文件名由服务端按集号与官方标题生成，用户选的文件名只用来取扩展名
			...(slot ? { slotId: slot.id, slotTitle: slotTitleOf(slot) } : {}),
		},
	}).catch(() => null);
	if (!result) {
		return;
	}
	if (slot) {
		emit('slot-filled', result);
	} else {
		emit('uploaded', result);
	}
}

/**
 * 占位行的动作。
 *
 * 「补文件」与「删掉这条占位」的语义完全不同：前者会真的落一个文件并登记成集，
 * 后者只是承认「这一集我不准备下载」。删除会记进 `dismissedSlots`，再同步也不会补回来。
 */
async function runSlotCommand(command: string, slot: SeasonSlot) {
	if (command === 'upload') {
		await uploadVideo(slot);
		return;
	}
	if (command === 'network') {
		await searchFromNetwork(void 0, slot);
		return;
	}
	if (command === 'remove') {
		await removeSlot(slot);
	}
}

async function removeSlot(slot: SeasonSlot) {
	const confirmed = await confirmDialog({
		title: '删除占位',
		message: `删除「${slotTitleOf(slot)}」这条空集占位？之后再按 Bangumi 补齐也不会把它补回来。`,
		confirmText: '删除',
		danger: true,
	});
	if (!confirmed) {
		return;
	}
	try {
		const result = await deleteSeasonSlot(props.season.id, slot.id);
		// 占位只是本地列表的一部分，删掉后直接替换，不必重取季与集
		props.season.setSlots(result.slots);
		ElMessage.success('占位已删除');
	} catch (caught) {
		ElMessage.warning(caught instanceof Error ? caught.message : '删除失败，请稍后重试');
	}
}

/**
 * 点击行：正常态播放；编辑集数或集标题时不播放。
 *
 * 集数输入框失焦会自动保存，点卡片空白处同样先触发 blur；若这一下发生在编辑中，
 * 先结束编辑、不播放，否则表现为「点了没反应」。标题失焦会先于 click 结束编辑，
 * 这一下靠按下时记住的 `editingPointerClick` 拦住，不会顺带把视频放起来。
 */
function playRow(row: SeasonRow) {
	if (row.kind !== 'episode') {
		return;
	}
	if (!canPlaySeasonRow(row.kind, isEditing.value || editingPointerClick)) {
		cancelNumberEdit();
		return;
	}
	emit('play', row.episode);
}

/** 按下时的编辑态。标题失焦早于 click，只按 click 时刻的状态判断会漏掉「刚结束编辑」这一下 */
let editingPointerClick = false;

/** 标题失焦会先于 click 清除编辑态，按下时先记住状态并保留到本次点击结束。 */
function markEditingPointer() {
	editingPointerClick = isEditing.value;
}

function clearEditingPointerAfterClick() {
	queueMicrotask(() => {
		editingPointerClick = false;
	});
}

function setTitleEditing(episodeId: string, editing: boolean) {
	if (editing) {
		editingTitleId.value = episodeId;
	} else if (editingTitleId.value === episodeId) {
		editingTitleId.value = '';
	}
}

/** 「新增」下拉：两条路径都落在这一季上，入口只保留一个，避免标题行变成工具条 */
async function runIngestCommand(command: string) {
	if (command === 'upload') {
		await uploadVideo();
		return;
	}
	if (command === 'network') {
		await searchFromNetwork();
		return;
	}
	if (command === 'slots') {
		await syncSlots();
	}
}

/**
 * 按 Bangumi 补齐空集占位。
 *
 * 集数只认条目里真实存在的剧集：已有文件的集、已有占位、用户删掉的占位都不会重复补，
 * 所以反复点也只会补上真正缺的那些。
 */
async function syncSlots() {
	try {
		status.onSorting();
		const result = await syncSeasonSlots(props.season.id);
		props.season.setSlots(result.slots);
		ElMessage.success(
			result.added
				? `已按 Bangumi 补 ${result.added} 个空集占位（应为 ${result.expected} 集）`
				: `没有需要补的集：Bangumi 记 ${result.expected} 集，其余已有文件或已删过占位`,
		);
	} catch (caught) {
		ElMessage.warning(caught instanceof Error ? caught.message : '补齐失败，请稍后重试');
	} finally {
		status.offSorting();
	}
}

/**
 * 从蜜柑搜索资源。
 *
 * 只产出磁力（复制 / 唤起客户端），不直接写库：落位要等 P10 的下载引擎或换源流程。
 * 抽屉关闭不需要刷新详情页——这一步还没有任何磁盘或库变化。
 */
async function searchFromNetwork(episode?: Episode, slot?: SeasonSlot) {
	await openDrawer<void>({
		component: SourceSearchDrawer,
		// 标题直接写数据源：抽屉里是蜜柑的条目，不写成泛泛的「从网络获取」
		title: slot ? `补第 ${slot.number} 集 · 从蜜柑获取` : episode ? '从蜜柑更换片源' : '从蜜柑获取',
		drawerProps: { size: '720px', direction: 'rtl', closeOnClickModal: false },
		componentProps: {
			seasonId: props.season.id,
			seasonTitle: props.season.title,
			seriesId: props.season.seriesId,
			...(episode ? { replaceEpisodeId: episode.id, replaceEpisodeTitle: episode.title } : {}),
			// 绑定时任务带占位 id：落位的文件名由占位生成，下完就是这一集
			...(slot ? { slotId: slot.id, slotTitle: slotTitleOf(slot) } : {}),
			// 任务入库（含刷新后的自动落位）时详情页要重取系列；换源还会带回 id 映射
			onTaskPlaced: (task: DownloadTaskView) => emit('download-placed', task),
		},
	}).catch(() => null);
}

/** 集卡片的更多菜单：集级别的动作都从这里分发 */
async function runEpisodeCommand(command: string, episode: Episode) {
	if (command === 'replace') {
		await replaceEpisode(episode);
		return;
	}
	if (command === 'replace-local') {
		await replaceFromSeasonFile(episode);
		return;
	}
	if (command === 'replace-network') {
		await searchFromNetwork(episode);
	}
}

/**
 * 用季目录里已有的文件换源。
 *
 * 外部下载器（迅雷）下完不会进任务表，文件只会以「多出一集」的形式出现；
 * 选它当片源后：旧文件进回收目录、集 id 迁移、标题/排序/类型保留。
 * 候选只列本季其它文件——把这一集自己换给自己等于把片源搬进回收站。
 */
async function replaceFromSeasonFile(episode: Episode) {
	// 集 DTO 的 `path` 是绝对路径，接口只收文件名：目录部分不能带给服务端
	const candidates = props.season.episodes
		.filter((item) => item.id !== episode.id)
		.map((item) => {
			const name = fileNameOf(item.path);
			// 集标题默认就是文件名去扩展名，与它相同的标题摆出来只是重复一遍文件名
			const stem = name.replace(/\.[^.]+$/, '');
			return { name, title: item.title && item.title !== stem ? item.title : '' };
		});
	if (!candidates.length) {
		ElMessage.warning('这一季还没有其它文件：先把下载好的文件放进季目录，刷新后再试');
		return;
	}
	const picked = await openDialog<{ name: string }>({
		component: ReplaceSourceDialog,
		title: '用本季已有文件换源',
		dialogProps: { width: '520px' },
		componentProps: { targetName: fileNameOf(episode.path), candidates },
	}).catch(() => null);
	if (!picked) {
		return;
	}
	try {
		const result = await replaceEpisodeFromSeasonFile(props.season.id, episode.id, picked.name);
		if (result.replace) {
			emit('replaced', result.replace);
		}
		// 成功提示由宿主统一给出（详情页与季页都监听 `replaced`，文案按 `trashed` 区分
		// 「已入回收目录 / 移动失败留在原处」）。这里再弹一条会变成两句重复的提示，
		// 而且这句写死「已移入」，与服务端 `trashed: false` 的真实结果矛盾。
	} catch {
		// 失败原因由 API 拦截器统一提示；保留当前列表，用户可以重选
	}
}

/**
 * 更换某一集的片源。
 *
 * 同一套上传对话框，只是带上目标集 id：服务端会落位新文件、把旧文件移入回收目录，
 * 并把旧 id 的绑定迁到新 id。结果里的 `replace` 由详情页处理（重取系列 + 应用 id 映射）。
 */
async function replaceEpisode(episode: Episode) {
	const result = await openDialog<FinalizeVideoResult>({
		component: UploadVideoDialog,
		title: '更换片源',
		dialogProps: { width: '560px', closeOnClickModal: false },
		componentProps: {
			seasonId: props.season.id,
			seasonTitle: props.season.title,
			replaceEpisodeId: episode.id,
			replaceEpisodeTitle: episode.title,
		},
	}).catch(() => null);
	if (result?.replace) {
		emit('replaced', result.replace);
	}
}

/**
 * 行列表：真实集 + 空集占位。
 *
 * 排序逻辑在 `utils/seasonTimeline.ts`（纯函数，有单测）：没有占位时**原样返回**，
 * 因此已有季的显示顺序不受这次改动影响。
 */
const rows = computed(() => buildSeasonRows(episodes.value, props.season.slots));
const hasSlots = computed(() => props.season.slots.length > 0);

/**
 * 行首的集数标签。
 *
 * 有集号时显示「第 1 集」，合并集显示「第 1-3 集」——一个文件装了连续三集，
 * 只写起始值会让下一行直接从「第 4 集」开始，看起来像漏了两集。
 *
 * 没有集号的集不拼「第 N 集」：那个 N 只是季内序号，不是官方集号，
 * 写成「第 N 集」等于把索引冒充成事实。占位本身就是官方集号，照旧显示。
 */
function rowNumberLabel(row: SeasonRow) {
	if (row.kind === 'slot') {
		return `第 ${row.slot.number} 集`;
	}
	const range = formatEpisodeRange(row.episode.episodeNumber, row.episode.episodeNumberEnd);
	return range ? `第 ${range} 集` : String(row.episode.sort).padStart(2, '0');
}

/** 标题里的「共 N 集」把占位也算上：它们同样是这一季应有的集，只是还没文件 */
const totalCount = computed(() => rows.value.length);

/**
 * 这一季是否一项目录级的「季信息」都没有。
 *
 * 判据用 `isMainSeasonSelectable()`（内部就是 `hasSeasonProfile()`，与服务端投影、
 * 主季候选同一份），不在组件里另写一套空值判断，否则会出现「顶部能选、这里却说没资料」。
 * 首帧 `season` 还是空对象时 `id` 为空，此时不提示。
 */
const profileMissing = computed(() => Boolean(props.season.id) && !isMainSeasonSelectable(props.season));

/**
 * 标题是否已经吸在全局 header 下方。
 *
 * CSS 没有「粘住」的伪类，只能用标题的实时位置反推：top 到达 sticky 阈值即视为吸顶。
 * 监听最近的可滚动祖先（主容器的 `el-scrollbar__wrap`），并用 rAF 合并滚动回调，
 * 避免每帧对每个季各做一次布局读取。
 */

const rootRef = useTemplateRef('rootRef');

onMounted(() => {
	const root = rootRef.value?.$el as HTMLElement | undefined;
	const header = root?.querySelector('.el-collapse-item__header');
	if (!header) {
		return;
	}
	const stickyTop = Number.parseFloat(getComputedStyle(header).top) || 0;
	const scroller = header.closest('.el-scrollbar__wrap');
	let frame = 0;
	const update = () => {
		frame = 0;
		if (header.getBoundingClientRect().top <= stickyTop + 0.5) {
			status.onIsStuck();
		} else {
			status.offIsStuck();
		}
	};
	const onScroll = () => {
		if (frame) {
			return;
		}
		frame = requestAnimationFrame(update);
	};
	scroller?.addEventListener('scroll', onScroll, { passive: true });
	update();
	onBeforeUnmount(() => {
		scroller?.removeEventListener('scroll', onScroll);
		if (frame) {
			cancelAnimationFrame(frame);
		}
	});
});

const status = useVueStatusRef('sorting', 'menuOpen', 'isStuck');

/** 下拉展开时要禁用同一行的按钮，`visible-change` 只回传布尔值 */
function setMenuOpen(value: boolean) {
	if (value) {
		status.onMenuOpen();
		return;
	}
	status.offMenuOpen();
}
const episodesRef = useTemplateRef('episodesRef');
/**
 * 拖拽操作的本地镜像：season.episodes 是 customRef，原地 splice 不会触发更新，
 * 因此排序必须在镜像数组上完成，成功后再通过 setEpisodes() 回写关系。
 *
 * 使用 shallowRef 而非 ref：ref 会把领域对象包成 Proxy 并丢失私有字段类型，
 * shallowRef 只跟踪数组引用，元素保持原始实例。
 */
const episodes = shallowRef<Episode[]>([]);
const editingNumberId = ref('');
const editingTitleId = ref('');
const numberDraft = ref('');
/** 正在选择集类型标记的集 id 与自定义输入草稿 */
const kindEditingId = ref('');
const kindDraft = ref('');
/**
 * 当前仍留在列表里的集 id。
 *
 * 编辑态按 id 记录：集被换源或系列刷新掉时，编辑器是直接卸载的，不会走 blur，
 * 残留的 id 会让这个季的卡片点击被永久挡住。按当前行过滤一次即可自愈。
 */
const rowEpisodeIds = computed(
	() => new Set(rows.value.flatMap((row) => (row.kind === 'episode' ? [row.episode.id] : []))),
);
/** 集资料（集数或集标题）是否正在编辑，卡片点击据此让路 */
const isEditing = computed(
	() => rowEpisodeIds.value.has(editingNumberId.value) || rowEpisodeIds.value.has(editingTitleId.value),
);
/** 拖拽前的顺序快照，仅在提交失败时用于恢复 */
let orderSnapshot: Episode[] = [];

watch(
	() => props.season.episodes,
	(list) => {
		// 原地替换保持数组引用不变，避免拖拽实例持有过期数组
		episodes.value.splice(0, episodes.value.length, ...list);
		triggerRef(episodes);
	},
	{ immediate: true },
);

useDraggable(episodesRef, episodes, {
	animation: 180,
	handle: '.drag-handle',
	ghostClass: 'episode-ghost',
	// 默认 clone 会 JSON 深拷贝被拖拽项，Episode 实例含 Ref 循环引用会抛错，拖拽只需要原对象
	clone: (episode) => episode,
	onStart() {
		orderSnapshot = [...episodes.value];
	},
	onEnd(event) {
		// 拖拽库可能原地 splice 数组，shallowRef 不会自动追踪，这里显式触发序号重算
		triggerRef(episodes);
		void commitSort(event.oldIndex, event.newIndex);
	},
});

/**
 * 提交季标题。
 *
 * 标题允许清空：服务端会还原为默认标题（季目录名），数据层用返回值同步本地值，
 * 因此这里不做非空校验，只在内容未变化时跳过请求。
 * `updateTitle()` 内部采用乐观更新与失败回滚，不需要额外处理异常。
 */
async function updateSeasonTitle(value: string) {
	const title = value.trim();
	if (title === props.season.title) {
		return;
	}
	await props.season.updateTitle(title);
}

/** 提交集标题，规则与季标题一致 */
async function updateEpisodeTitle(episode: Episode, value: string) {
	const title = value.trim();
	if (title === episode.title) {
		return;
	}
	await episode.updateTitle(title);
}

/**
 * 进入集数编辑。
 *
 * 打开后立刻聚焦并全选：Enter 保存、Esc 取消、失焦自动保存，三个出口都挂在输入框上，
 * 不聚焦就收不到。`preventScroll` 避免聚焦把卡片顶进视口中央。
 */
async function beginNumberEdit(episode: Episode) {
	editingNumberId.value = episode.id;
	/*
	 * 没有集号就留空，不能预填 `sort`。
	 *
	 * 行首在没有集号时显示的是季内序号（`06`），预填成 `6` 再回车会被
	 * `saveEpisodeNumber()` 当成「用户改成第 6 集」写进库：点开看一眼就回车，
	 * 额外视频头上就多了一个假集号，和「那个 N 只是序号」的口径正好相反。
	 * 留空后回车等于「不设置」，与清空集号是同一个结果，不会产生写入。
	 */
	numberDraft.value = isUndefined(episode.episodeNumber) ? '' : String(episode.episodeNumber);
	await nextTick();
	const root = rootRef.value?.$el as HTMLElement | undefined;
	const input = root?.querySelector<HTMLInputElement>('.number-input input');
	input?.focus({ preventScroll: true });
	input?.select();
}

function cancelNumberEdit() {
	editingNumberId.value = '';
}

async function saveEpisodeNumber(episode: Episode) {
	// Enter 保存后输入框随即卸载、Esc 先清编辑态：晚到的 blur 不能再发一次请求
	if (status.sorting || editingNumberId.value !== episode.id) {
		return;
	}
	const value = numberDraft.value.trim();
	const number = value ? Number(value) : null;
	if (number !== null && (!/^\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(number))) {
		ElMessage.warning('集数数字需为 0 或正数，可填写小数；清空后只显示季内序号');
		return;
	}
	if (number === (episode.episodeNumber ?? null)) {
		cancelNumberEdit();
		return;
	}
	status.onSorting();
	try {
		const result = await saveEpisodeNumberRequest(episode.id, number);
		const current = new Map(episodes.value.map((item) => [item.id, item]));
		// 服务端返回的是**整季**剧集：别的设备刚新增的集本地没有实例，跳过它（刷新后才出现），
		// 不能写非空断言——那会把「Cannot read properties of undefined」当成保存失败弹给用户
		const ordered = result.flatMap((item) => {
			const local = current.get(item.id);
			if (!local) {
				return [];
			}
			local.syncNumberAndSort(item);
			return [local];
		});
		props.season.setEpisodes(ordered);
		cancelNumberEdit();
	} catch (error) {
		ElMessage.warning(error instanceof Error ? error.message : '集数数字保存失败');
	} finally {
		status.offSorting();
	}
}

/**
 * 集类型标记入口文案与面板状态。
 *
 * 正片只显示「+ 标记」的虚线提示（悬停才露），已标记时显示实际文案并常驻；
 * 面板打开时把自定义输入预填成当前自定义标记，预设或正片则留空。
 */
function kindButtonLabel(kind: EpisodeKind) {
	return episodeKindLabel(kind) || '+ 标记';
}

function normalizedKind(kind: EpisodeKind) {
	return normalizeEpisodeKind(kind);
}

function isMarkedKind(kind: EpisodeKind) {
	return normalizedKind(kind) !== EPISODE_KIND_MAIN;
}

function setKindOpen(episode: Episode, visible: boolean) {
	if (!visible) {
		closeKindMenu();
		return;
	}
	kindEditingId.value = episode.id;
	const current = normalizedKind(episode.kind);
	const custom = current !== EPISODE_KIND_MAIN && !episodeKinds.some((item) => item.value === current);
	kindDraft.value = custom ? current : '';
}

function closeKindMenu() {
	kindEditingId.value = '';
	kindDraft.value = '';
}

/**
 * 设置集类型标记。
 *
 * 选中预设、自定义或取消设置后立即写回并收起面板；请求期间按 `kindRef` 防重，
 * 失败时数据层已回滚，界面不需要额外提示。
 */
async function setEpisodeKind(episode: Episode, kind: EpisodeKind) {
	if (episode.kindRef) {
		return;
	}
	const next = normalizeEpisodeKind(kind);
	if (next === normalizedKind(episode.kind)) {
		closeKindMenu();
		return;
	}
	await episode.updateKind(next);
	closeKindMenu();
}

function applyCustomKind(episode: Episode) {
	const next = normalizeEpisodeKind(kindDraft.value);
	// 空输入或「正片 / main」不是自定义标记：交给预设与「取消设置」，不当作自定义提交
	if (next === EPISODE_KIND_MAIN) {
		return;
	}
	void setEpisodeKind(episode, next);
}

const customKindValue = computed(() => normalizeEpisodeKind(kindDraft.value));

/**
 * 编辑态下阻止点击冒泡。
 *
 * 季标题位于折叠面板头部、集标题位于点击即播放的卡片内，
 * 只有正在编辑时才需要拦截点击，否则保持原有的展开与播放行为。
 */
function stopEditClick(event: MouseEvent) {
	const target = event.target as HTMLElement | null;
	if (target?.closest('[contenteditable="true"]')) {
		event.stopPropagation();
	}
}

/**
 * 提交拖拽结果。服务端会按“移动到第 N 位”把区间内其它集 ±1 平移，
 * 因此只提交被拖动的那一集，不能逐条提交。
 */
async function commitSort(oldIndex?: number, newIndex?: number) {
	if (status.sorting || isUndefined(oldIndex) || isUndefined(newIndex) || oldIndex === newIndex) {
		return;
	}
	const moved = episodes.value[newIndex];
	if (!moved) {
		return;
	}
	const targetSort = newIndex + 1;
	status.onSorting();
	try {
		const success = await moved.updateSort(targetSort);
		if (!success) {
			// 请求失败时 updateSort 已回滚自身 sort，这里把本地顺序恢复成拖拽前的状态
			episodes.value.splice(0, episodes.value.length, ...orderSnapshot);
			triggerRef(episodes);
			return;
		}
		// 其余集的 sort 已被服务端平移，本地同步镜像避免字段与显示顺序长期不一致
		episodes.value.forEach((episode, index) => episode.syncSort(index + 1));
		props.season.setEpisodes([...episodes.value]);
	} finally {
		status.offSorting();
	}
}
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use 'sass:map';
@use '@/scss/token.scss' as token;

.season {
	--radius: 15px;
	// 面板轮廓只画一次，画在根节点（`.el-collapse-item.season`）上，用 `box-shadow`
	// 而不是 `border`：边框会进盒模型，Element 折叠动画按 `scrollHeight` 量高度，
	// 切换瞬间多出/少掉 1px，看到的就是「底边闪一下」；阴影不占布局、也不参与测量。
	// 自定义属性不会求值 Sass 函数，颜色必须插值。
	--ring: 0 0 0 1px #{map.get(token.$theme, 'l-4')};
	// 标题与内容必须同色：标题吸顶时不能透出滚动内容，内容区就得跟着用不透明底
	--el-collapse-header-bg-color: #{map.get(token.$theme, 'd-2')};
	--el-collapse-header-text-color: #{token.$text-color-primary};
	--el-collapse-header-font-size: 1rem;
	--el-collapse-content-bg-color: #{map.get(token.$theme, 'd-2')};
	--el-collapse-content-font-size: 0.875rem;
	--el-collapse-content-text-color: #{token.$text-color-primary};
	border: 0;
	border-radius: var(--radius);
	background-color: map.get(token.$theme, 'd-2');
	box-shadow: var(--ring);
	// 不能加 overflow: hidden：祖先一旦裁剪溢出，标题栏的 sticky 就会失效。
	// 圆角改由标题栏顶部和内容区底部分别声明。
	:deep(.el-collapse-item__header) {
		position: sticky;
		// 吸在全局 header 底边。间距用内边距表达，留出缝隙会让滚动内容从缝里穿过去
		top: token.$header-height;
		z-index: 10;
		height: auto;
		min-height: unset;
		padding: 26px 20px 20px;
		// 轮廓在根节点上，标题不能再带边框：两条线会重影，而且 Element 给标题的
		// 默认底边正是展开时压在内容顶端的那条
		border: 0;
		border-radius: var(--radius) var(--radius) 0 0;
		// 吸顶必须用不透明底：半透明会让集卡片从标题下面透出来
		background-color: map.get(token.$theme, 'd-2');
		// 层次感只靠向下的渐变，不用 box-shadow：阴影会在左右两侧发灰。
		// 默认隐藏，吸顶时才显示——没吸顶时标题和内容连在一起，加阴影反而像断裂
		&::after {
			content: '';
			position: absolute;
			inset: 100% 0 auto;
			height: 10px;
			display: none;
			background: linear-gradient(to bottom, rgba(#000, 0.22), transparent);
			pointer-events: none;
		}
	}
	:deep(.el-collapse-item__wrap) {
		// Element 默认给内容区一条 1px 底边；它的高度就是展开动画的高度，
		// 这条边会贴着动画边缘从标题下面一路扫到底部，必须去掉
		border: 0;
		border-radius: 0 0 var(--radius) var(--radius);
	}
	:deep(.el-collapse-item__content) {
		padding: 0;
	}
	// 吸顶后才把标题从内容里「抬」起来
	&.is-stuck {
		:deep(.el-collapse-item__header::after) {
			display: block;
		}
	}
	// 收起后只剩标题栏一条，四角都要圆，也不该再压一层阴影到下一个季上
	&:not(.is-active) {
		:deep(.el-collapse-item__header) {
			border-radius: var(--radius);
			&::after {
				display: none;
			}
		}
	}
}

.season-title {
	display: flex;
	flex-direction: row;
	align-items: center;
	gap: 5px;
	line-height: 1;
	// 季标题复用文本编辑器，字号与颜色在这里对齐原有标题样式
	.season-name {
		font-size: 1rem;
		color: token.$text-color-primary;
	}
	.count {
		color: token.$text-color-secondary;
		font-size: 0.875rem;
	}

	// 合并后季来自不同系列，用浅色描边的小标签区分来源，不抢标题的视觉重心
	.group {
		padding: 1px 8px;
		border: 1px solid map.get(token.$theme, 'l-2');
		border-radius: 10px;
		color: map.get(token.$theme, 'l-6');
		font-size: 0.75rem;
		line-height: 1.4;
	}

	/**
	 * 「未同步季信息」提示。
	 *
	 * 用暖橙色而不是主题色：它不是状态标签，而是「这一季还没配资料、值得你去补」的提醒。
	 * 主题色在五套配色里含义各不相同（有时只是品牌色），暖橙在所有主题下都读作「待处理」。
	 * 描边 + 半透明底与 `.group` 同尺寸，标题行不会因为多一个胶囊而换行。
	 */
	.missing-profile {
		padding: 1px 8px;
		border: 1px solid rgba(255, 196, 120, 0.4);
		border-radius: 10px;
		background-color: rgba(255, 176, 80, 0.12);
		color: #ffc98a;
		font-size: 0.75rem;
		line-height: 1.4;
		white-space: nowrap;
	}

	/**
	 * 上传入口常驻但低调，hover 才提亮。
	 *
	 * 每年番动辄两三季，每季都挂一个显眼按钮会把标题行变成工具条；
	 * 需要它的人会悬停找，不需要的人看不见。
	 */
	.upload-entry {
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 3px 8px;
		border: 1px solid transparent;
		border-radius: 10px;
		background: none;
		color: map.get(token.$theme, 'l-6');
		cursor: pointer;
		font-size: 0.75rem;
		line-height: 1.4;
		transition:
			color 0.15s ease,
			border-color 0.15s ease,
			background-color 0.15s ease;

		&:hover {
			border-color: map.get(token.$theme, 'l-3');
			background-color: map.get(token.$theme, 'd-4');
			color: token.$text-color-primary;
		}
	}
}

.episodes {
	display: grid;
	grid-template-columns: repeat(4, 1fr);
	gap: 10px;
	padding: 5px 20px;
	@media (max-width: 1500px) {
		grid-template-columns: repeat(3, 1fr);
	}
	@media (max-width: 1250px) {
		grid-template-columns: repeat(2, 1fr);
	}
	@media (max-width: 950px) {
		grid-template-columns: repeat(1, 1fr);
	}
	// 窄屏左右各 20px 太奢侈，和页面留白对齐
	@include device.mobile {
		gap: 8px;
		padding: 5px #{token.$mobile-padding};
	}
}

.episode {
	cursor: pointer;
	display: flex;
	flex-direction: column;
	justify-content: center;
	gap: 1em;
	padding: calc(0.9em - 1px) 0.9em;
	font-size: 0.875rem;
	line-height: 1.2em;
	color: token.$text-color-primary;
	border-radius: 10px;
	border: 1px solid transparent;
	background-color: map.get(token.$theme, 'd-4');
	position: relative;
	transition:
		border-color 0.3s ease,
		box-shadow 0.3s ease,
		background-color 0.3s ease;
	&:hover,
	&.active {
		border-color: map.get(token.$theme, 'l-2');
		box-shadow:
			0 0 5px map.get(token.$theme, 'l-2') inset,
			0 0 3px map.get(token.$theme, 'd-3') inset;
		background-color: map.get(token.$theme, 'd-3');
	}
	&.active {
		background-color: map.get(token.$theme, 'd-2');
	}
	.index {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		width: 100%;
	}

	.number-button {
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}

	.number-button:hover {
		text-decoration: underline;
	}

	/**
	 * 没有集号时的标签退化成季内序号。
	 *
	 * 等宽数字让 09 与 10 宽度一致，右侧标题的起始位置不会随集数进位抖动；
	 * 轻微降透明度是唯一的区分——它不是官方集号，但也不该看起来像被禁用。
	 */
	.number-button--index,
	.number-index {
		font-variant-numeric: tabular-nums;
		opacity: 0.85;
	}

	.number-input {
		width: 75px;
	}

	/**
	 * 集类型标签。
	 *
	 * 尺寸按「最小可点」控制：10px 字、圆角胶囊只比文字高一点，
	 * 避免在集号行里挤出一块显眼的按钮。正片态只露「+ 特别篇」的虚线提示，
	 * 特别篇态换成实线亮边；两者宽度接近，悬停时不会跳变。
	 */
	.kind {
		flex-shrink: 0;
		margin-left: auto;
		padding: 0 5px;
		border: 1px dashed map.get(token.$theme, 'l-2');
		border-radius: 999px;
		color: map.get(token.$theme, 'l-7');
		font-size: 0.625rem;
		line-height: 1.6;
		white-space: nowrap;
		cursor: pointer;
		user-select: none;
		opacity: 0;
		transition:
			opacity 0.2s ease,
			border-color 0.15s ease,
			background-color 0.15s ease,
			color 0.15s ease;
	}

	&:hover .kind,
	&.active .kind {
		opacity: 1;
	}

	/**
	 * 没有悬停能力的设备上常显。
	 *
	 * 手机与只读设备上标记不渲染（模板由 `editable` 控制），这条是给触屏电脑的：
	 * 只靠 hover 显示的话，「特别篇」标记永远看不见也点不到。
	 */
	@include device.coarse-pointer {
		.kind {
			opacity: 1;
		}
	}

	// 悬停才把虚线换成实边、字提亮：虚线本身看不出可点，靠这一下反馈
	.kind:hover {
		border-style: solid;
		border-color: map.get(token.$theme, 'l-4');
		background-color: map.get(token.$theme, 'd-2');
		color: map.get(token.$theme, 'l-9');
	}

	.kind--marked {
		opacity: 1;
		border-style: solid;
		border-color: map.get(token.$theme, 'l-3');
		background-color: map.get(token.$theme, 'd-2');
		color: map.get(token.$theme, 'l-9');
	}

	// 已经标了集类型，悬停表示「点了可以改或取消」，所以反而压暗，和未标记态区分开
	.kind--marked:hover {
		border-color: map.get(token.$theme, 'l-2');
		color: map.get(token.$theme, 'l-7');
	}

	.kind--busy {
		pointer-events: none;
		opacity: 0.6;
	}

	/**
	 * 更多操作入口。
	 *
	 * 与集类型标签同一档：默认透明，悬停或激活才露出——集卡片的主角是标题，
	 * 每张都挂一个可见按钮会把列表变成工具条。触屏设备常显，否则 hover 不出来就点不到。
	 */
	.episode-more {
		flex-shrink: 0;
		opacity: 0;
		transition: opacity 0.2s ease;
	}

	&:hover .episode-more,
	&.active .episode-more {
		opacity: 1;
	}

	@include device.coarse-pointer {
		.episode-more {
			opacity: 1;
		}
	}

	.more {
		display: flex;
		align-items: center;
		padding: 2px;
		border: 0;
		border-radius: 6px;
		background: none;
		color: map.get(token.$theme, 'l-7');
		cursor: pointer;
		transition: color 0.15s ease;
		&:hover {
			color: token.$text-color-primary;
		}
	}
	.episode-title {
		flex: 1;
		min-width: 0;
		word-break: break-all;
		color: token.$text-color-secondary;
		// 标题编辑入口跟随卡片悬停；键盘聚焦时与触屏上仍能看到。
		:deep(.edit) {
			opacity: 0;
			pointer-events: none;
		}
		&:focus-within :deep(.edit) {
			opacity: 1;
			pointer-events: auto;
		}
		@include device.coarse-pointer {
			:deep(.edit) {
				opacity: 1;
				pointer-events: auto;
			}
		}
	}
	&:hover .episode-title :deep(.edit) {
		opacity: 1;
		pointer-events: auto;
	}
	.last-episode {
		// 与集类型标签同一行，靠右排列；不参与压缩，避免标签挤压时图标变形
		flex-shrink: 0;
		color: map.get(token.$theme, 'l-9');

		// 手机与只读设备不渲染「特别篇」按钮，这个图标就没有靠右的推力了，自己顶到行尾
		&.push-right {
			margin-left: auto;
		}
	}
}

/**
 * 空集占位行。
 *
 * 与真实集的区分只靠「虚线边 + 待补标签 + 淡化的标题」：颜色一多会把列表花掉，
 * 而这张卡片本身不能点（没有文件可播），所以连 hover 的高亮也不给。
 * 编辑动作收在右侧同一个「+」菜单里，不额外占横向空间。
 */
.episode--slot {
	cursor: default;
	border-style: dashed;
	border-color: rgba(#fff, 0.24);
	background-color: transparent;

	&:hover {
		border-color: rgba(#fff, 0.4);
		background-color: rgba(#fff, 0.05);
		box-shadow: none;
	}

	.slot-tag {
		flex-shrink: 0;
		padding: 0 6px;
		font-size: 0.75rem;
		line-height: 1.5em;
		border-radius: 100px;
		color: map.get(token.$theme, 'l-7');
		background-color: rgba(#fff, 0.08);
	}

	.slot-title {
		color: map.get(token.$theme, 'l-6');
	}

	.episode-more {
		// 占位的主要动作就是「补文件」，不必等悬停才出现
		opacity: 1;
	}

	.more {
		// 加号是这一行唯一的动作，给一个可见的圆底，避免看起来像装饰符号
		border-radius: 100px;
		background-color: rgba(#fff, 0.12);
	}
}

// 季与集两级手柄共用同一套视觉：热区 24px、图标 16px，负外边距抵消留白不影响排版
.drag-handle,
.season-handle {
	cursor: grab;
	opacity: 0.5;
	width: 24px;
	height: 24px;
	margin: -4px;
	border-radius: 4px;
	user-select: none;
	&:hover {
		opacity: 1;
		color: token.$text-color-primary;
	}
	&:active {
		cursor: grabbing;
	}
}

// 拖动占位仅降低透明度，避免与卡片自身的 hover 效果叠加
.episode-ghost {
	opacity: 0.5;
}

/** 拖拽手柄只对可编辑的电脑渲染（见模板的 `editable`）：手机上按住会先滚动页面，松手又容易误触播放 */

/**
 * 窄屏集卡片。
 *
 * 行高从桌面的一行文字抬到 52px 以上，行内两行（集号 + 集标题）之间留 6px，
 * 手指纵向滑动时不容易点到隔壁；字号也抬一档，14px 在手机上偏小。
 */
@include device.mobile {
	.season {
		:deep(.el-collapse-item__header) {
			// 顶栏在窄屏更矮，吸顶偏移要跟着走，否则会压住顶栏下面 12px 的内容
			top: token.$mobile-header-height;
			// 桌面给标题栏留了 26px 上内边距（配合吸顶的呼吸感），手机上一行标题撑不起这块空白
			padding: 12px #{token.$mobile-padding} 10px;
		}
	}

	/**
	 * 季标题在窄屏拆成两行：标题独占一行，集数落到下一行。
	 *
	 * 原来是「标题 + 集数 + 折叠箭头」挤一行：长标题被压成两行，集数还会被拆成
	 * 「（共 25 / 集）」，机型窄一点或系统字号大一点就更乱。改成 grid 后集数固定
	 * 在标题下方，宽度再窄也只是标题多折一行，两者不会互相挤压。
	 *
	 * 只写在窄屏块里，桌面仍是原来的单行（`display: flex`）。
	 */
	.season-title {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: 2px 6px;
		line-height: 1.3;

		.season-handle {
			grid-column: 1;
			grid-row: 1;
			align-self: center;
		}

		.season-name {
			grid-column: 2;
			grid-row: 1;
			min-width: 0;
		}

		.count {
			grid-column: 2;
			grid-row: 2;
			justify-self: start;
			font-size: 0.8125rem;
		}

		.group {
			grid-column: 2;
			grid-row: 3;
			justify-self: start;
		}

		// 缺资料提示单独占一行：与来源标签同列，标签顺延到下一行，两者不会叠在一起
		.missing-profile {
			grid-column: 2;
			grid-row: 3;
			justify-self: start;
		}

		.missing-profile + .group {
			grid-row: 4;
		}
	}

	.episode {
		min-height: 52px;
		padding: 12px;
		gap: 6px;
		font-size: 0.9375rem;
	}

	.kind {
		padding: 0 6px;
		font-size: 0.6875rem;
	}
}
</style>

<style lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;

/**
 * 集类型选择浮层根节点由 Element 渲染，没有 scoped 属性，主题变量只能在这里覆盖。
 * 默认按亮色主题取白底，不换会在深色卡片上弹出一个白块。
 */
body .el-popper.episode-kind-popper {
	--el-bg-color-overlay: #{map.get(token.$theme, 'd-5')};
	--el-popper-bg-color-light: #{map.get(token.$theme, 'd-5')};
	--el-border-color-light: #{map.get(token.$theme, 'l-3')};
	--el-popover-bg-color: #{map.get(token.$theme, 'd-5')};
	--el-popover-border-color: #{map.get(token.$theme, 'l-3')};
	--el-popover-border-radius: 12px;
	--el-popover-padding: 14px;
	--el-box-shadow-light: 0 14px 34px rgba(0, 0, 0, 0.46);
	color: map.get(token.$theme, 'l-9');

	.el-popper__arrow::before {
		background-color: map.get(token.$theme, 'd-5');
		border-color: map.get(token.$theme, 'l-3');
	}

	/**
	 * 集类型选择面板：Element 把浮层渲染到 body，原 scoped 样式嵌在 `.season`
	 * 选择器下匹配不到弹层内容，这里改为挂在 popper 根节点下的全局样式。
	 *
	 * 三个预设等分一行点完，自定义输入与「设置」同一行，底部只在非正片时露出
	 * 「取消设置」；选中态用主题色实底 + 粗体，和卡片上常驻的 `.kind--marked`
	 * 标签形成从「入口」到「当前值」的同一套主题色语言。
	 */
	.kind-panel {
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-width: 0;
		font-family: inherit;
	}

	.kind-panel__title {
		margin: 0;
		@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-6'));
		letter-spacing: 0.04em;
	}

	.kind-panel__options {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 6px;
	}

	.kind-option {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		height: 30px;
		padding: 0 6px;
		border: 1px solid map.get(token.$theme, 'l-3');
		border-radius: 8px;
		background-color: map.get(token.$theme, 'd-4');
		color: map.get(token.$theme, 'l-8');
		font: inherit;
		font-size: 0.75rem;
		line-height: 1;
		white-space: nowrap;
		cursor: pointer;
		transition:
			border-color 0.15s ease,
			background-color 0.15s ease,
			color 0.15s ease;

		&:hover:not(:disabled) {
			border-color: map.get(token.$theme, 'l-2');
			background-color: map.get(token.$theme, 'd-2');
			color: map.get(token.$theme, 'l-9');
		}

		&:focus-visible {
			outline: 2px solid color-mix(in srgb, var(--theme) 72%, transparent);
			outline-offset: 1px;
		}

		&.is-active {
			border-color: map.get(token.$theme, 'primary');
			background-color: map.get(token.$theme, 'primary');
			color: map.get(token.$theme, 'l-9');
			font-weight: 600;
		}

		&:disabled {
			opacity: 0.5;
			cursor: default;
		}
	}

	.kind-panel__custom {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 6px;

		input {
			width: 100%;
			min-width: 0;
			height: 30px;
			padding: 0 9px;
			border: 1px solid map.get(token.$theme, 'l-3');
			border-radius: 8px;
			background-color: rgba(0, 0, 0, 0.24);
			color: map.get(token.$theme, 'l-9');
			font: inherit;
			font-size: 0.75rem;
			outline: none;
			transition:
				border-color 0.15s ease,
				background-color 0.15s ease,
				box-shadow 0.15s ease;

			&:hover:not(:disabled) {
				border-color: map.get(token.$theme, 'l-2');
			}

			&:focus {
				border-color: color-mix(in srgb, var(--theme) 72%, transparent);
				box-shadow: 0 0 0 2px color-mix(in srgb, var(--theme) 22%, transparent);
			}

			&::placeholder {
				color: map.get(token.$theme, 'l-5');
			}

			&:disabled {
				opacity: 0.5;
				cursor: default;
			}
		}
	}

	.kind-panel__apply {
		flex-shrink: 0;
		height: 30px;
		padding: 0 12px;
		border: 1px solid map.get(token.$theme, 'l-3');
		border-radius: 8px;
		background-color: map.get(token.$theme, 'd-3');
		color: map.get(token.$theme, 'l-9');
		font: inherit;
		font-size: 0.75rem;
		line-height: 1;
		cursor: pointer;
		transition:
			border-color 0.15s ease,
			background-color 0.15s ease,
			color 0.15s ease;

		&:hover:not(:disabled) {
			border-color: map.get(token.$theme, 'l-2');
			background-color: map.get(token.$theme, 'd-2');
		}

		&:focus-visible {
			outline: 2px solid color-mix(in srgb, var(--theme) 72%, transparent);
			outline-offset: 1px;
		}

		&:disabled {
			opacity: 0.45;
			cursor: default;
		}
	}

	.kind-panel__clear {
		align-self: flex-start;
		padding: 0;
		border: 0;
		background: none;
		color: map.get(token.$theme, 'l-6');
		font: inherit;
		font-size: 0.75rem;
		line-height: 1.5;
		cursor: pointer;
		transition: color 0.15s ease;

		&:hover:not(:disabled) {
			color: map.get(token.$theme, 'l-9');
		}

		&:focus-visible {
			outline: 2px solid color-mix(in srgb, var(--theme) 72%, transparent);
			outline-offset: 2px;
			border-radius: 4px;
		}

		&:disabled {
			opacity: 0.5;
			cursor: default;
		}
	}
}
</style>
