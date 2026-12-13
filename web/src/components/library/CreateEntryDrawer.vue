<template>
	<div class="create-entry">
		<StepBar :steps="['选目录', '选条目', '确认创建']" :step="step" />

		<el-scrollbar class="content">
			<!-- 步骤 1：目录 -->
			<div v-if="step === 0" class="panel">
				<el-form
					ref="step0Form"
					:model="nameModel"
					:rules="directoryRules"
					label-position="top"
					:disabled="status.submitting"
				>
					<el-form-item v-if="isSeries" label="创建到哪个根目录">
						<el-select v-model="rootIndex" class="root-select" placeholder="选择允许的根目录">
							<el-option
								v-for="root in roots"
								:key="root.index"
								:label="rootName(root.path)"
								:value="root.index"
							>
								<span class="root-option">
									<span class="root-option-name">{{ rootName(root.path) }}</span>
									<span class="root-option-path">{{ root.path }}</span>
								</span>
							</el-option>
						</el-select>
						<p v-if="!roots.length" class="warn">
							还没有配置允许的根目录。先在本机用 <code>dir add</code> 添加，再回来新建。
						</p>
					</el-form-item>

					<!--
						系列目录名：可以自己输入（新建系列），也可以直接选一个当前根目录下已有的系列
						（往它里面加一季）。选已有系列时目录名不变，因此不会撞名。

						用 autocomplete 而不是 select：`allow-create` 必须按回车/点选项才把输入提交成值，
						用户打完字直接点「下一步」时模型还是空的；autocomplete 的 v-model 跟着打字走，
						候选只是「顺手选一个已有系列」。
					-->
					<el-form-item v-if="isSeries" label="系列目录名" prop="seriesName" required>
						<el-autocomplete
							v-model="seriesName"
							class="series-input"
							placeholder="输入新目录名，或选一个已有系列"
							:fetch-suggestions="fetchSeriesSuggestions"
							:debounce="0"
							:trigger-on-focus="true"
							:fit-input-width="true"
							value-key="value"
							popper-class="create-entry-suggestions"
							:disabled="!roots.length"
							@select="handleSeriesNameChange"
							@change="handleSeriesNameChange"
						>
							<template #default="{ item }">
								<span class="series-option">
									<span class="series-option-name">{{ item.title }}</span>
									<span class="series-option-meta">{{ item.seasonCount }} 季 · {{ item.name }}</span>
								</span>
							</template>
						</el-autocomplete>
						<!-- 选中的是已有系列时把后果说清楚：这里只会新增一季，不会改系列目录与系列资料 -->
						<p v-if="pickedSeries" class="series-hint">
							已有系列，将向它添加一季（现有
							{{ pickedSeries.seasons.length }} 季）。目录名不可改名，保持不变。
						</p>
					</el-form-item>

					<el-form-item label="季目录名" prop="seasonName" required>
						<el-input v-model="seasonName" maxlength="80" :placeholder="seasonPlaceholder" />
					</el-form-item>
				</el-form>

				<div class="path-preview">
					<span class="path-label">将创建</span>
					<code class="path-value" :title="seriesPreview">{{ ellipsisPath(seriesPreview) }}</code>
					<template v-if="seriesPreview !== seasonPreview">
						<el-icon class="path-arrow"><Right /></el-icon>
						<code class="path-value" :title="seasonPreview">{{ ellipsisPath(seasonPreview) }}</code>
					</template>
				</div>

				<p class="tip">
					目录名创建后不可改名：目录名是 id 的一部分，改名等于换了一个实体，资料与播放进度会失联。
				</p>
			</div>

			<!-- 步骤 2：选条目 -->
			<div v-else-if="step === 1" class="panel">
				<div class="search-bar">
					<el-input
						v-model="keyword"
						class="search-input"
						placeholder="中文名 / 原名，例如：进击的巨人"
						:prefix-icon="SearchIcon"
						clearable
						@keyup.enter="runKeywordSearch"
					/>
					<el-button :loading="status.searching" @click="runKeywordSearch">搜索</el-button>
				</div>
				<div class="search-meta">
					<!--
						时间范围：本季 + 最近五年 + 「更早」年份下拉。点一下就换范围，
						不再走「复选框 + 隐藏状态」；胶囊摆最近几年，更早的年份走下拉。
					-->
					<div class="range-chips" role="group" aria-label="检索范围">
						<button
							v-for="range in RANGE_CHOICES"
							:key="range.key"
							class="range-chip"
							:class="{ active: range.key === selectedRange }"
							type="button"
							@click="pickRange(range.key)"
						>
							{{ range.label }}
						</button>
						<!--
							精确时间：任意年份 + 具体季度。胶囊只摆最近五年，
							「更早的年份」与「某一季」都在这个面板里选；
							选中后触发器直接显示实际范围（如「2016 年 4 月」）。
						-->
						<el-popover
							:visible="status.preciseVisible"
							@update:visible="setPreciseVisible"
							trigger="click"
							placement="bottom-start"
							popper-class="precise-time-popper"
							:show-arrow="false"
							:width="244"
							@show="syncPickerYear"
						>
							<template #reference>
								<button
									class="range-chip precise-chip"
									:class="{ active: isPreciseRange }"
									type="button"
									aria-haspopup="dialog"
								>
									{{ preciseLabel }}
									<el-icon class="precise-arrow"><ArrowDown /></el-icon>
								</button>
							</template>
							<div class="precise-panel">
								<div class="precise-head">
									<!--
										年份下拉**不 teleport**：弹层挂在 body 上时，点选项会被 popover
										判成「点击外部」而把面板关掉，于是「选完年再点季度」断成两截。
										留在面板内，点选项仍属于面板内部，面板只有选季度/全年才收起。
									-->
									<el-select
										v-model="pickerYear"
										class="precise-year"
										size="small"
										filterable
										:teleported="false"
									>
										<el-option
											v-for="year in YEAR_CHOICES"
											:key="year"
											:label="`${year} 年`"
											:value="year"
										/>
									</el-select>
									<span class="precise-tip">点季度立即检索</span>
								</div>
								<div class="quarter-grid" role="group" aria-label="季度">
									<button
										type="button"
										class="quarter"
										:class="{ active: isYearActive }"
										@click="applyPrecise()"
									>
										全年
									</button>
									<button
										v-for="item in QUARTERS"
										:key="item.quarter"
										type="button"
										class="quarter"
										:class="{ active: isQuarterActive(item.quarter) }"
										@click="applyPrecise(item.quarter)"
									>
										{{ item.label }}
									</button>
								</div>
							</div>
						</el-popover>
					</div>
					<span class="search-hint">{{ searchHint }}</span>
				</div>

				<div v-loading="status.searching" class="grid-wrap">
					<!-- 快速抵达：按星期跳转；没有作品的星期置灰，点了也没东西可看 -->
					<div v-if="groupedCandidates.length > 1" class="week-jump">
						<button
							v-for="day in WEEK_LABELS"
							:key="day.key"
							class="week-chip"
							type="button"
							:disabled="!hasWeek(day.key)"
							@click="scrollToWeek(day.key)"
						>
							{{ day.short }}
						</button>
						<button v-if="hasWeek(0)" class="week-chip" type="button" @click="scrollToWeek(0)">未定</button>
					</div>

					<template v-if="groupedCandidates.length">
						<div v-for="group in groupedCandidates" :key="group.key" class="week-group">
							<div :ref="(el) => setWeekRef(group.key, el)" class="week-head">
								<span class="week-title">{{ group.label }}</span>
								<span class="week-line" />
								<span class="week-count">{{ group.items.length }} 部</span>
							</div>
							<div class="grid">
								<button
									v-for="item in group.items"
									:key="item.id"
									class="cell"
									:class="{ picked: item.id === pickedId }"
									:title="item.name"
									@click="pick(item)"
								>
									<el-image v-if="item.cover" class="cell-cover" :src="item.cover" fit="cover">
										<template #error>
											<span class="cell-placeholder">{{
												(item.nameCn || item.name).slice(0, 1)
											}}</span>
										</template>
									</el-image>
									<span v-else class="cell-cover cell-placeholder">
										{{ (item.nameCn || item.name).slice(0, 1) }}
									</span>
									<span class="cell-name">{{ item.nameCn || item.name }}</span>
									<span v-if="item.nameCn && item.name !== item.nameCn" class="cell-origin">
										{{ item.name }}
									</span>
									<span class="cell-sub">{{ sublineOf(item) }}</span>
									<el-icon v-if="item.id === pickedId" class="cell-check"><Check /></el-icon>
								</button>
							</div>
						</div>
						<!-- 翻页放在分组末尾：新到的条目会并进已有的星期分组，不需要另一块列表 -->
						<div class="more">
							<el-button v-if="status.hasMore" :loading="status.loadingMore" @click="loadMore"
								>加载更多</el-button
							>
							<span v-else class="more-end">已到末尾</span>
						</div>
					</template>
					<p v-else-if="!status.searching" class="empty">
						{{
							status.searched ? '没有找到条目，换个关键词或年份试试' : '选一个年份，或输入关键词开始检索'
						}}
					</p>
				</div>
			</div>

			<!-- 步骤 3：确认 -->
			<div v-else class="panel confirm">
				<div v-if="detail" class="subject">
					<el-image v-if="coverOf(detail)" class="subject-cover" :src="coverOf(detail)" fit="cover">
						<template #error>
							<span class="subject-cover-fallback">{{ (detail.nameCn || detail.name).slice(0, 1) }}</span>
						</template>
					</el-image>
					<span v-else class="subject-cover subject-cover-fallback">
						{{ (detail.nameCn || detail.name).slice(0, 1) }}
					</span>
					<div class="subject-info">
						<p class="subject-title">{{ detail.nameCn || detail.name }}</p>
						<p class="subject-origin">{{ detail.name }}</p>
						<p class="subject-meta">{{ sublineOf(detail) }}</p>
						<p v-if="detail.tags.length" class="subject-tags">{{ detail.tags.slice(0, 6).join(' · ') }}</p>
						<p v-if="detail.summary" class="subject-summary">{{ detail.summary }}</p>
					</div>
				</div>

				<el-form
					ref="confirmForm"
					:model="nameModel"
					:rules="directoryRules"
					label-position="top"
					class="confirm-form"
					:disabled="status.submitting"
				>
					<!-- 选的是已有系列时目录名不可改：它已经是磁盘上的实体，这里只新增一季 -->
					<el-form-item v-if="isSeries" label="系列目录名" prop="seriesName">
						<el-input
							v-model="seriesName"
							maxlength="80"
							:disabled="!!pickedSeries"
							placeholder="例如：进击的巨人"
						/>
					</el-form-item>
					<el-form-item label="季目录名" prop="seasonName">
						<el-input v-model="seasonName" maxlength="80" :placeholder="seasonPlaceholder" />
					</el-form-item>
					<el-form-item label="季标题（写在当前季上的条目资料）">
						<el-input v-model="seasonTitle" maxlength="200" placeholder="留空则用条目名" />
					</el-form-item>
					<!-- 已有系列的主节点标题与简介已经存在，这一屏只加一季，不再写系列资料 -->
					<el-form-item v-if="isSeries && !pickedSeries" label="系列主节点标题">
						<el-input v-model="seriesTitle" maxlength="200" placeholder="留空则与季标题相同" />
					</el-form-item>
					<!--
						新建季与「往已有系列里加季」都要选并入方式：新建系列的首季固定独立，
						因为那是这个系列唯一的一张卡。
					-->
					<el-form-item v-if="showEntryMode" label="这一季怎么展示">
						<el-radio-group v-model="entryMode">
							<el-radio value="independent">独立展示（首页单独成卡）</el-radio>
							<el-radio value="merge">并入现有季</el-radio>
						</el-radio-group>
					</el-form-item>
					<el-form-item v-if="showEntryMode && entryMode === 'merge'" label="并入到">
						<el-select v-model="hostSeasonId" placeholder="选择目标季">
							<el-option
								v-for="season in entrySeasonChoices"
								:key="season.id"
								:label="season.title"
								:value="season.id"
							/>
						</el-select>
					</el-form-item>
				</el-form>

				<div class="sizes">
					<p class="sizes-label">图集顺序 · 第一张是封面</p>
					<!-- 已选排一行：拖动即改顺序，序号就是最终图集位置 -->
					<VueDraggable
						v-if="sizes.length"
						v-model="sizes"
						class="pick-bar"
						:animation="160"
						ghost-class="pick-ghost"
						filter=".remove"
						:prevent-on-filter="false"
					>
						<div
							v-for="size in sizes"
							:key="size"
							class="pick-chip"
							:title="`${sizeLabel(size)}（拖动排序）`"
						>
							<img
								v-if="detail?.images[size]"
								:src="detail.images[size]"
								:alt="sizeLabel(size)"
								loading="lazy"
							/>
							<span v-else class="pick-chip-fallback">{{ sizeLabel(size).slice(0, 1) }}</span>
							<span class="pick-order">{{ sizes.indexOf(size) + 1 }}</span>
							<button
								class="remove"
								type="button"
								:aria-label="`移除${sizeLabel(size)}`"
								@click.stop="toggleSize(size)"
							>
								<el-icon><Close /></el-icon>
							</button>
						</div>
					</VueDraggable>
					<p v-else class="sizes-hint">还没选封面，点下面的档位添加。</p>

					<!-- 未选的档位仍保留原卡片：点一次就加入已选尾部 -->
					<div v-if="availableSizes.length" class="sizes-list">
						<button
							v-for="size in availableSizes"
							:key="size.value"
							class="size"
							:class="{ missing: !detail?.images[size.value] }"
							:disabled="!detail?.images[size.value]"
							:title="detail?.images[size.value] ? `加入${size.label}` : '条目没有这一档图片'"
							@click="toggleSize(size.value)"
						>
							<img
								v-if="detail?.images[size.value]"
								:src="detail.images[size.value]"
								:alt="size.label"
								loading="lazy"
							/>
							<span class="size-label">{{ size.label }}</span>
						</button>
					</div>
					<p class="sizes-hint">默认只下载大图，不勾选就不下载，之后也能在条目资料里补。</p>
				</div>

				<!-- 新建季才有「已有图片」：新系列还没有 .img 文件可复用 -->
				<div v-if="!isSeries && props.seriesId" class="reuse">
					<p class="sizes-label">复用这个系列已有的图片</p>
					<p v-if="status.loadingImages" class="sizes-hint">正在读取 .img…</p>
					<template v-else-if="localFiles.length">
						<VueDraggable
							v-if="pickedRefs.length"
							v-model="pickedRefs"
							class="pick-bar"
							:animation="160"
							ghost-class="pick-ghost"
							filter=".remove"
							:prevent-on-filter="false"
						>
							<div
								v-for="reference in pickedRefs"
								:key="reference"
								class="pick-chip"
								:title="`${reuseName(reference)}（拖动排序）`"
							>
								<img :src="reuseUrl(reference)" :alt="reuseName(reference)" loading="lazy" />
								<span class="pick-order">{{ pickedRefs.indexOf(reference) + 1 }}</span>
								<button
									class="remove"
									type="button"
									:aria-label="`移除${reuseName(reference)}`"
									@click.stop="toggleReuse(reference)"
								>
									<el-icon><Close /></el-icon>
								</button>
							</div>
						</VueDraggable>

						<div class="reuse-grid">
							<button
								v-for="file in localFiles"
								:key="file.name"
								class="reuse-cell"
								:class="{ picked: pickedRefs.includes(file.name) }"
								:title="file.name"
								@click="toggleReuse(file.name)"
							>
								<img :src="reuseUrl(file.name)" :alt="file.name" loading="lazy" />
								<el-icon v-if="pickedRefs.includes(file.name)" class="reuse-check"><Check /></el-icon>
							</button>
						</div>
					</template>
					<p v-else class="sizes-hint">这个系列的 .img 里还没有图片</p>
					<p class="sizes-hint">下载的条目封面排在前面（首图即封面），复用的图片按上面排序条的顺序追加。</p>
				</div>

				<p v-if="error" class="error">{{ error }}</p>
			</div>
		</el-scrollbar>

		<!-- 抽屉没有 footer 插槽：按钮由内容自己渲染，整组随步骤切换 -->
		<div class="footer">
			<el-button v-if="step === 0" @click="props.dialog.cancel()">取消</el-button>
			<el-button v-else :disabled="status.submitting" @click="step -= 1">上一步</el-button>
			<!--
				目录名留空时**不禁用**按钮：禁用的按钮点不动、也不说为什么。
				点下去走表单校验，错误直接贴在字段下方。
			-->
			<el-button v-if="step < 2" type="primary" :disabled="!canLeave" @click="goNext">下一步</el-button>
			<el-button v-else type="primary" :loading="status.submitting" :disabled="status.submitting" @click="submit">
				创建
			</el-button>
		</div>
	</div>
</template>

<script setup lang="ts">
import type {
	BangumiDiscoverCandidate,
	BangumiDiscoverSearchInput,
	BangumiDiscoverSubject,
} from '@/@types/bangumi-discover';
import type { CreateEntryResult, LibraryRootEntries, LibraryRootOption } from '@/@types/library-create';
import type { BangumiImageSize } from '@/@types/bangumi-sync';
import type { DialogManager } from '@/utils/dialog';
import { ArrowDown, Check, Close, Right, Search as SearchIcon } from '@element-plus/icons-vue';
import { ElMessage, type FormInstance, type FormRules } from 'element-plus';
import type { SeriesImageFile } from '~types/videos';
import { createLibrarySeason, createLibrarySeries, getLibraryEntries, getLibraryRoots } from '@/api/library';
import { getSeriesImages } from '@/api/series';
import { getImageUrl } from '~shared/server-route-config';
import { getSeriesPath } from '@/utils/series';
import { getBangumiSubjects, searchBangumi } from '@/api/bangumi';
import { ellipsisPath, joinPathPreview, suggestSeasonName } from '@/utils/entryName';
import { directoryNameRule, entryNameRule, requiredName, uniqueNameRule } from '@/utils/formRules';
import { isSameEntryName } from '~shared/entry-name';
import {
	quarterKeyOf,
	rangeChoice,
	rangeChoices,
	yearChoices,
	yearKeyOf,
	type BangumiRangeKey,
} from '@/utils/bangumiRange';
import StepBar from '@/components/common/StepBar.vue';
import { VueDraggable } from 'vue-draggable-plus';

/**
 * 选择动画 / 添加季：两步选择（目录、条目）+ 一步确认。
 *
 * 三步固定：选目录 → 选条目 → 确认。目录名与条目都是显式输入，
 * **不猜**（不自动加 `(1)`、不按关键词默认选中第一条），避免用户回头找不到自己刚建的东西。
 *
 * 服务端才是名称策略与权限的裁判：这里只做「自动填充前先洗一遍」与按钮可用性，
 * 提交失败的原样留在确认步骤，用户改完可直接重试。
 *
 * 容器是 `openDrawer()` 的 `el-drawer`（宽 720px、上限 82vw、窄屏铺满）：
 * 三步里最长的一段是条目检索网格，抽屉占满高度才不会把「确认」挤出可视区。
 * el-drawer 没有 footer 插槽，页脚按钮由本组件渲染（见 `.footer`）。
 */
const props = defineProps<{
	/** 由 `openDialog` 注入的控制器 */
	dialog: DialogManager<CreateEntryResult>;
	mode: 'series' | 'season';
	/** 新建季时必须给：目录固定在该系列下 */
	seriesId?: string;
	/** 新建季时的系列绝对路径，仅用于路径预览 */
	seriesPath?: string;
	/** 新建季时的现有季数，用来说明季目录名的命名建议（只进占位提示，不预填） */
	seasonCount?: number;
	/** 新建季时的「并入现有季」候选（来自详情页已经拿到的季列表，不额外请求） */
	seasons?: Array<{ id: string; title: string; directoryName: string }>;
}>();

const isSeries = computed(() => props.mode === 'series');
const step = ref(0);
const status = useVueStatusRef(
	'submitting',
	'searching',
	'searched',
	'hasMore',
	'loadingMore',
	'loadingImages',
	'preciseVisible',
);

/** 精确时间弹层只回传布尔值，这里翻译成 on/off */
function setPreciseVisible(value: boolean) {
	if (value) {
		status.onPreciseVisible();
		return;
	}
	status.offPreciseVisible();
}
const error = ref('');

/** 目录 */
const roots = ref<LibraryRootOption[]>([]);
const rootIndex = ref(0);
/**
 * 当前根目录下的目录名与已有系列。
 *
 * 系列目录名有两种用法：打一个新名字（新建系列），或直接选一个已有系列（往它里面加一季）。
 * 后者必须从列表里来——磁盘上的目录已经存在，再「新建」同名目录只会 409。
 */
const rootEntries = ref<LibraryRootEntries>({ directories: [], series: [] });
const seriesName = ref('');
/**
 * 季目录名**没有默认值**：目录名是 id 的一部分、创建后不可改，
 * 预填一个「第 N 季」会让用户一路点到底、最后落下一个自己没看过的名字。
 * 只在占位提示里给写法建议（`suggestSeasonName`），要不要用由用户决定。
 */
const seasonName = ref('');
/** 两个输入框的表单模型：校验规则按字段名去这里取值，ref 变了这里跟着变 */
const nameModel = computed(() => ({ seriesName: seriesName.value, seasonName: seasonName.value }));
/** 选中的已有系列：目录名与列表某一项相同时视为「往它里面加季」，而不是新建同名目录 */
const pickedSeries = computed(() => {
	const name = seriesName.value.trim();
	if (!name) {
		return void 0;
	}
	return rootEntries.value.series.find((item) => isSameEntryName(item.name, name));
});

/**
 * 新建系列时**不许撞名**的目录。
 *
 * 根下所有目录里排除「已有系列」那几项：那些本身就是去处（选中它们就是加季），
 * 撞名的只有「建了目录却没有视频、扫描不出系列」的情况——对这个名字建系列会 409，
 * 所以要在提交前就说清楚。
 */
const blockedSeriesNames = computed(() =>
	rootEntries.value.directories.filter(
		(name) => !rootEntries.value.series.some((item) => isSameEntryName(item.name, name)),
	),
);

/** 目标系列下已有的季目录名：新建系列时为空，选已有系列 / 新建季时是判重基线 */
const takenSeasonNames = computed(() => {
	if (!isSeries.value) {
		return (props.seasons ?? []).map((season) => season.directoryName);
	}
	return (pickedSeries.value?.seasons ?? []).map((season) => season.name);
});

/** 「这一季怎么展示」只在新建季、或往已有系列里加季时出现；新建系列的首季固定独立 */
const showEntryMode = computed(() => !isSeries.value || Boolean(pickedSeries.value));
/** 季目录名的写法建议：`第 N 季`，N 由目标系列现有的季数推出来 */
const seasonPlaceholder = computed(() => {
	const count = isSeries.value ? (pickedSeries.value?.seasons.length ?? 0) : (props.seasonCount ?? 0);
	return `例如：${suggestSeasonName(count)}`;
});

/** 「并入目标」的季候选：来自被选中的系列，或详情页传进来的季列表 */
const entrySeasonChoices = computed(() => pickedSeries.value?.seasons ?? props.seasons ?? []);

/** 系列目录名的候选条目（`value` 是 autocomplete 的取值键，也是目录名） */
interface SeriesSuggestion {
	value: string;
	name: string;
	title: string;
	seasonCount: number;
}

/**
 * 系列目录名的候选：当前根目录下已有的系列。
 *
 * 本地过滤，不打接口（列表已经整份拿到了）；关键词同时匹配目录名与标题——
 * 用户记得的往往是作品名（标题），而写进磁盘的是目录名。
 */
function fetchSeriesSuggestions(query: string, callback: (items: SeriesSuggestion[]) => void) {
	const keyword = query.trim().toLowerCase();
	callback(
		rootEntries.value.series
			.filter(
				(item) =>
					!keyword || item.name.toLowerCase().includes(keyword) || item.title.toLowerCase().includes(keyword),
			)
			.map((item) => ({
				value: item.name,
				name: item.name,
				title: item.title,
				seasonCount: item.seasons.length,
			})),
	);
}

const step0Form = useTemplateRef('step0Form');
const confirmForm = useTemplateRef('confirmForm');
/**
 * 目录名的校验规则（两步共用）。
 *
 * 必填与「不重名」都挂在这里，而不是靠禁用按钮：禁用的按钮点不动、也不说为什么。
 * 重名的基线是响应式的（根目录、目标系列都会变），所以规则用 computed 生成。
 */
const directoryRules = computed<FormRules>(() => ({
	...(isSeries.value
		? {
				seriesName: [
					requiredName('系列目录名'),
					directoryNameRule('系列目录名', {
						// 根下已有目录都算「存在」：名字能落在磁盘上，就不该被名称策略再拦一次
						existing: () => rootEntries.value.directories,
						// 其中有目录扫不出系列：对这个名字「新建」只会 409，要引导去选已有系列
						blocked: () => blockedSeriesNames.value,
						blockedMessage:
							'该根目录下已有同名目录，但它不是一个可识别的系列。换个名字，或从列表里选一个已有系列',
					}),
				],
			}
		: {}),
	seasonName: [
		requiredName('季目录名'),
		// 重名先判：撞上已有季目录时，「不能重复」比「字符不合法」是更该先说的一句
		uniqueNameRule('季目录', () => takenSeasonNames.value, '该系列下已有同名季目录，换一个名字'),
		entryNameRule(),
	],
}));

/** 检索 */
const keyword = ref('');
const candidates = ref<BangumiDiscoverCandidate[]>([]);
/** 分组后的候选；周一…周日，最后是「未定档」 */
const groupedCandidates = computed(() => groupByWeekday(candidates.value));
/** 分组标题的 DOM 引用，快速跳转靠它 scrollIntoView（滚动容器是 el-scrollbar 的 wrap） */
const weekRefs = new Map<number, HTMLElement>();
/** 首屏取 3 页（30 条）：当季常见量，正好铺满一屏多一点 */
const SEARCH_PAGES_FIRST = 3;
/** 加载更多一次 2 页（20 条）：比首屏小，点一下不至于滚太久 */
const SEARCH_PAGES_MORE = 2;
/**
 * 当前这次检索：`input` 供「加载更多」原样复现，`caption` 只用于结果区说明。
 *
 * 翻页必须复用同一份条件：每页重新拼一遍，某次改动后就可能第二页按另一套条件查
 * （表现为候选跳变、明明没到底却「没有更多」）。
 */
const activeQuery = ref<{ input: BangumiDiscoverSearchInput; caption: string } | null>(null);
const nextOffset = ref(0);
/** 结果区说明：范围或关键词 + 条数，翻页时一起变 */
const searchHint = computed(() => {
	if (!status.searched || !candidates.value.length) {
		return '';
	}
	const total = `共 ${candidates.value.length} 条`;
	return activeQuery.value ? `${activeQuery.value.caption} · ${total}` : total;
});

/** 选中条目 */
const pickedId = ref<number | null>(null);
const detail = ref<BangumiDiscoverSubject | null>(null);

/** 确认页的编辑项 */
/** 新建季的展示方式：独立成卡，或并入某个现有季 */
const entryMode = ref<'independent' | 'merge'>('independent');
const hostSeasonId = ref('');
const seasonTitle = ref('');
const seriesTitle = ref('');
const sizes = ref<BangumiImageSize[]>(['large']);
/** 该系列 .img 里的已有图片（新建季时可复用） */
const localFiles = ref<SeriesImageFile[]>([]);
/** 已选复用图片的引用（`.img/x.jpg`），数组顺序即追加顺序 */
const pickedRefs = ref<string[]>([]);

const SIZE_OPTIONS: Array<{ value: BangumiImageSize; label: string }> = [
	{ value: 'large', label: '大图' },
	{ value: 'common', label: '中图' },
	{ value: 'medium', label: '小图' },
	{ value: 'small', label: '缩略' },
];

/** 还没加入图集的档位：固定按大→小排列，不跟着已选顺序走 */
const availableSizes = computed(() => SIZE_OPTIONS.filter((option) => !sizes.value.includes(option.value)));

/** 档位的中文名，用于排序条的提示与移除按钮的 aria-label */
function sizeLabel(value: BangumiImageSize) {
	return SIZE_OPTIONS.find((option) => option.value === value)?.label ?? value;
}

/** 周一…周日；未定档单独一组，不猜成周一 */
const WEEK_LABELS = [
	{ key: 1, short: '一', label: '周一' },
	{ key: 2, short: '二', label: '周二' },
	{ key: 3, short: '三', label: '周三' },
	{ key: 4, short: '四', label: '周四' },
	{ key: 5, short: '五', label: '周五' },
	{ key: 6, short: '六', label: '周六' },
	{ key: 7, short: '日', label: '周日' },
];

function groupByWeekday(items: BangumiDiscoverCandidate[]) {
	const buckets = new Map<number, BangumiDiscoverCandidate[]>();
	for (const item of items) {
		// 没有放送星期的归 0：未定档的作品不该被塞进周一
		const key = item.airWeekday ?? 0;
		const bucket = buckets.get(key) ?? [];
		bucket.push(item);
		buckets.set(key, bucket);
	}
	const groups = WEEK_LABELS.map((day) => ({
		key: day.key,
		label: day.label,
		items: buckets.get(day.key) ?? [],
	})).filter((group) => group.items.length);
	if (buckets.get(0)?.length) {
		groups.push({ key: 0, label: '未定档', items: buckets.get(0)! });
	}
	return groups;
}

function setWeekRef(key: number, el: unknown) {
	if (el instanceof HTMLElement) {
		weekRefs.set(key, el);
		return;
	}
	weekRefs.delete(key);
}

function hasWeek(key: number) {
	return groupedCandidates.value.some((group) => group.key === key);
}

/** 跳转只滚内置滚动区，不动整页：抽屉是独立的应用，window 滚不了 */
function scrollToWeek(key: number) {
	weekRefs.get(key)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

const rootPath = computed(() => roots.value.find((root) => root.index === rootIndex.value)?.path ?? '');
const seriesPreview = computed(() => {
	if (!isSeries.value) {
		return props.seriesPath ? joinPathPreview(props.seriesPath, '') : (props.seriesId ?? '');
	}
	// 选已有系列时系列目录已经存在，预览要显示它的真实路径而不是「根 / 名字」
	const existing = pickedSeries.value;
	return existing ? existing.path : joinPathPreview(rootPath.value, seriesName.value);
});
const seasonPreview = computed(() => joinPathPreview(seriesPreview.value, seasonName.value));

/**
 * 时间范围胶囊：本季 + 最近五年，外加一个「精确时间」面板（任意年份 / 具体月份）。
 *
 * 每次打开抽屉重算（`rangeChoices()` 默认取 `new Date()`），跨年后不会停在上一年；
 * 区间计算与文案都在 `utils/bangumiRange.ts`，那里有单测守着季度与月份边界。
 *
 * 打开抓一次 `NOW` 而不是每个 computed 各自 `new Date()`：季度末/年末跨点时，
 * 「本季」的胶囊与结果区的文案会来自两个不同时刻。
 */
const NOW = new Date();
const RANGE_CHOICES = rangeChoices(NOW);
/** 精确时间面板的年份：今年 → 1960，由近到远 */
const YEAR_CHOICES = yearChoices(NOW);
/**
 * 面板里的季度按钮。
 *
 * 用季度而不是月份：番剧按「1 / 4 / 7 / 10 月新番」分季，用户说的「2016 年 4 月」
 * 指的就是这一季的全部作品；把 12 个月平铺出来反而要自己去凑三个月。
 */
const QUARTERS = [1, 2, 3, 4].map((quarter) => ({ quarter, label: `${(quarter - 1) * 3 + 1} 月` }));
/**
 * 当前范围：`season`（本季）、`2024`（整年）、`2024-04`（某年某月），或 `null`。
 *
 * `null` 表示「这次结果与范围无关」（按关键词搜的）：胶囊全部熄掉，
 * 否则会摆着一个高亮的「2024 年」而结果里全是别的年份。
 */
const selectedRange = ref<BangumiRangeKey | null>('season');
const activeRange = computed(() => rangeChoice(selectedRange.value ?? 'season', NOW));

/** 当前范围不在胶囊里 = 用户在精确时间面板选的（更早的年份或具体季度） */
const isPreciseRange = computed(
	() => selectedRange.value !== null && !RANGE_CHOICES.some((range) => range.key === selectedRange.value),
);
/** 选中后触发器直接显示范围，否则只提示这里还能继续精确 */
const preciseLabel = computed(() => (isPreciseRange.value ? activeRange.value.label : '精确时间'));

/** 面板状态：年份选择器的当前值 + 弹层开关 */
const pickerYear = ref(NOW.getFullYear());

/** 打开面板时把年份对齐到当前范围：已在「2016 年 4 月」就不该还停在今年 */
function syncPickerYear() {
	const key = selectedRange.value;
	if (!key || key === 'season') {
		pickerYear.value = NOW.getFullYear();
		return;
	}
	const year = Number(key.slice(0, 4));
	pickerYear.value = Number.isInteger(year) ? year : NOW.getFullYear();
}

const isYearActive = computed(() => selectedRange.value === yearKeyOf(pickerYear.value));

function isQuarterActive(quarter: number) {
	return selectedRange.value === quarterKeyOf(pickerYear.value, quarter);
}

/**
 * 应用面板里的整年或某季度。
 *
 * 不传季度 = 整年。改年份本身不触发检索、也不关面板：用户往往是「先挑年、再点季度」，
 * 每动一下年份就查一次会多打几次上游。季度按钮与「全年」才是最终动作。
 */
function applyPrecise(quarter?: number) {
	status.offPreciseVisible();
	pickRange(quarter ? quarterKeyOf(pickerYear.value, quarter) : yearKeyOf(pickerYear.value));
}

/**
 * 步骤 1 的硬前提：根目录已配置。
 *
 * **不再把「季目录名填没填」算进禁用条件**：禁用的按钮点不动也不说原因，
 * 用户只会看到「下一步」灰着。目录名交给表单校验，点下去就地在字段下方报错。
 */
const canLeaveStep0 = computed(() => !isSeries.value || roots.value.length > 0);
const canLeaveStep1 = computed(() => pickedId.value !== null);
/**
 * 确认页的硬前提：条目详情已到 + 并入模式必须选了目标季。
 *
 * 两个目录名同样不进这里——空名字点「创建」会先过表单校验，错误贴在字段下方，
 * 而不是让按钮静默灰掉。
 */
const canSubmit = computed(() => {
	if (!detail.value) {
		return false;
	}
	// 往已有系列里加季时要选「独立 / 并入」，与新建季同一套前提
	if (showEntryMode.value) {
		return entryMode.value === 'independent' || Boolean(hostSeasonId.value);
	}
	return true;
});

/** 校验某个步骤的表单：失败时 Element 已把错误写在字段下方，这里只回答「能不能继续」 */
async function validateForm(form: FormInstance | null) {
	if (!form) {
		return true;
	}
	return form
		.validate()
		.then(() => true)
		.catch(() => false);
}

function rootName(root: string) {
	const normalized = root.replace(/[\\/]+$/, '');
	return normalized.split(/[\\/]/).pop() || normalized;
}

function sublineOf(item: BangumiDiscoverCandidate | BangumiDiscoverSubject) {
	return [item.date, item.eps ? `${item.eps} 话` : '', item.platform].filter(Boolean).join(' · ');
}

function coverOf(subject: BangumiDiscoverSubject) {
	return subject.images.large ?? subject.images.common ?? subject.images.medium ?? subject.images.small ?? '';
}

/** 读取该系列 .img 的图片清单；失败只留空列表，不影响创建 */
async function loadLocalImages() {
	if (!props.seriesId) {
		return;
	}
	status.onLoadingImages();
	try {
		localFiles.value = await getSeriesImages(props.seriesId);
	} catch {
		// 读取失败不该阻断创建：用户可以只下载条目封面
	} finally {
		status.offLoadingImages();
	}
}

/**
 * `SeriesImageFile.name` 本身就是完整引用（`.img/x.jpg`），不是文件名。
 *
 * 这里不再拼前缀：拼了会变成 `.img/.img/x.jpg`，缩略图与提交的引用一起错。
 */
function reuseName(reference: string) {
	return reference.replace(/^\.img\//, '');
}

/** 缩略图地址：引用是 / 分隔的，先拆段再交给路径工具 */
function reuseUrl(reference: string) {
	return getImageUrl(getSeriesPath(props.seriesPath ?? '', ...reference.split('/')));
}

function toggleReuse(reference: string) {
	const index = pickedRefs.value.indexOf(reference);
	if (index >= 0) {
		pickedRefs.value.splice(index, 1);
		return;
	}
	pickedRefs.value.push(reference);
}

async function loadRoots() {
	if (!isSeries.value) {
		return;
	}
	try {
		roots.value = await getLibraryRoots();
		rootIndex.value = roots.value[0]?.index ?? 0;
	} catch {
		// 列表拉不到时保持空数组：下一步按钮会禁用，并显示「还没有配置根目录」的提示
	}
	await loadEntries();
}

/**
 * 读当前根目录下的目录名与已有系列。
 *
 * 失败不阻断：列表为空时「系列目录名」仍可手打，重名只能靠服务端 409 兜底，
 * 而 409 的文案已经指向「换成选择已有系列」——总比整屏无法继续要好。
 */
async function loadEntries() {
	if (!isSeries.value || !roots.value.length) {
		return;
	}
	try {
		rootEntries.value = await getLibraryEntries(rootIndex.value);
	} catch {
		rootEntries.value = { directories: [], series: [] };
	}
}

/**
 * 换目标系列后重校季目录名。
 *
 * 重名基线跟着「哪个系列」变：同一个名字在一个新系列里可用、在已有系列里可能已经被占。
 * 只在季目录名非空时重校，避免用户还没填就弹出错误。
 */
function handleSeriesNameChange() {
	// 并入目标与展示方式属于上一个目标系列，换了就得重选（旧季 id 可能不属于新系列）
	entryMode.value = 'independent';
	hostSeasonId.value = '';
	const form = step0Form.value;
	if (!form) {
		return;
	}
	// 目录名本身就可能是「已有系列」或「建不了的目录」，选完立刻给结论，不等点下一步
	void form.validateField('seriesName').catch(() => null);
	if (seasonName.value.trim()) {
		void form.validateField('seasonName').catch(() => null);
	}
}

/**
 * 切根目录：名字属于上一个根，留着会预览出一个不存在的路径，判重也失去意义。
 *
 * 重新拉一次目录列表（不同根下的系列完全不同），并清掉已选系列带来的副作用。
 */
watch(rootIndex, (value, previous) => {
	if (!isSeries.value || value === previous) {
		return;
	}
	seriesName.value = '';
	rootEntries.value = { directories: [], series: [] };
	void loadEntries();
});

/**
 * 检索。
 *
 * `append` 就是「加载更多」：不清空已有候选，也不用整块 loading（那会让分组闪一下再回来），
 * 只把新到的按 id 追加到末尾。
 */
async function runSearch(query: { input: BangumiDiscoverSearchInput; caption: string }, append = false) {
	if (append) {
		status.onLoadingMore();
	} else {
		status.onSearching();
	}
	try {
		const result = await searchBangumi({
			...query.input,
			searchPages: append ? SEARCH_PAGES_MORE : SEARCH_PAGES_FIRST,
			...(append ? { offset: nextOffset.value } : {}),
		});
		if (append) {
			// 两次请求之间可能重叠（上游某页给不满、nextOffset 随之回退），按 id 挡掉已有的
			const seen = new Set(candidates.value.map((item) => item.id));
			candidates.value = [...candidates.value, ...result.candidates.filter((item) => !seen.has(item.id))];
		} else {
			candidates.value = result.candidates;
		}
		if (result.hasMore) {
			status.onHasMore();
		} else {
			status.offHasMore();
		}
		nextOffset.value = result.nextOffset;
		activeQuery.value = query;
		status.onSearched();
	} catch {
		// 失败提示由 API 层统一给出；保留上一次结果与 activeQuery，用户可原地重试
	} finally {
		status.offSearching();
		status.offLoadingMore();
	}
}

/** 按当前范围检索：顺手清空关键词，否则输入框里的字会让人以为还在按关键词搜 */
function runRangeSearch() {
	keyword.value = '';
	pickedId.value = null;
	// 从「关键词态」（没有范围）回来时落到本季，而不是保留一个空高亮
	selectedRange.value ??= 'season';
	void runSearch({
		input: { airDate: activeRange.value.airDate, sort: 'heat' },
		caption: activeRange.value.caption,
	});
}

/** 换范围：立刻重查，不要求用户再点一次「搜索」；重复点当前范围不重复请求 */
function pickRange(key: BangumiRangeKey) {
	if (key === selectedRange.value && status.searched) {
		return;
	}
	selectedRange.value = key;
	runRangeSearch();
}

function runKeywordSearch() {
	const text = keyword.value.trim();
	if (!text) {
		runRangeSearch();
		return;
	}
	pickedId.value = null;
	// 关键词检索不传 sort：上游默认按 match（相关性）排，比 heat 更贴近「我记得这个名字」
	selectedRange.value = null;
	void runSearch({ input: { keyword: text }, caption: `关键词「${text}」` });
}

/**
 * 加载更多。
 *
 * 直接复用 `activeQuery`：只把 `offset` 换成服务端给的 `nextOffset`。
 * 按钮只在 `hasMore` 时渲染，这里再判一次是为了挡住「连点」。
 */
function loadMore() {
	if (!activeQuery.value || status.loadingMore || !status.hasMore) {
		return;
	}
	void runSearch(activeQuery.value, true);
}

async function pick(candidate: BangumiDiscoverCandidate) {
	pickedId.value = candidate.id;
	// 目录名不再跟着条目走：系列目录名在第一步就已经填好（或选好了已有系列），
	// 而季目录要的是「第几季」这类区分，拿番剧名预填反而要用户先删掉再重打
	try {
		const [subject] = await getBangumiSubjects([candidate.id]);
		if (!subject) {
			ElMessage.warning('这个条目已经查不到详情，换一个试试');
			pickedId.value = null;
			return;
		}
		detail.value = subject;
		seasonTitle.value = subject.nameCn || subject.name;
		if (isSeries.value) {
			seriesTitle.value = subject.nameCn || subject.name;
		}
		// 默认只勾大图；条目没有大图时退到中图，避免「默认勾了却下不到」
		sizes.value = subject.images.large ? ['large'] : subject.images.common ? ['common'] : [];
		step.value = 2;
	} catch {
		pickedId.value = null;
	}
}

/** 勾选顺序即图集顺序：先勾的排前面 */
function toggleSize(size: BangumiImageSize) {
	const index = sizes.value.indexOf(size);
	if (index >= 0) {
		sizes.value.splice(index, 1);
		return;
	}
	sizes.value.push(size);
}

async function submit() {
	if (status.submitting) {
		return;
	}
	if (!detail.value) {
		error.value = '请先选一个条目';
		return;
	}
	if (!canSubmit.value) {
		// 只剩「并入现有季」没选目标季这一种：给一句说明，别让按钮静默无关
		error.value = '请选择要并入的目标季';
		return;
	}
	// 目录名必填：先过表单校验，错误挂在字段下方；不复用 `error` 那行，免得同一处错说两遍
	if (!(await validateForm(confirmForm.value))) {
		return;
	}
	status.onSubmitting();
	error.value = '';
	props.dialog.unclosable();
	try {
		const seasonProfile = {
			...(seasonTitle.value.trim() ? { title: seasonTitle.value.trim() } : {}),
		};
		const season = {
			directoryName: seasonName.value.trim(),
			subjectIds: [detail.value.id],
			...(Object.keys(seasonProfile).length ? { profile: seasonProfile } : {}),
			// 新建系列的首季固定独立；其余两种（新建季、往已有系列里加季）由用户在确认页选
			entry: {
				asEntry: !showEntryMode.value || entryMode.value === 'independent',
				hostSeasonId: entryMode.value === 'merge' ? hostSeasonId.value : '',
			},
			imageSizes: [...sizes.value],
			imageRefs: [...pickedRefs.value],
		};
		/**
		 * 三个分支：
		 * - 系列模式 + 选中的是已有系列 → 往那个系列里加一季（`createLibrarySeason`）；
		 * - 系列模式 + 新名字 → 建系列（连带首季）；
		 * - 季模式（详情页「添加季」）→ 往 `props.seriesId` 里加一季。
		 *
		 * 选已有系列时不提交 `seriesProfile`：系列目录与资料都已经存在，这一屏只写这一季。
		 */
		const existingSeriesId = isSeries.value ? (pickedSeries.value?.id ?? '') : (props.seriesId ?? '');
		const result = existingSeriesId
			? await createLibrarySeason({ seriesId: existingSeriesId, ...season })
			: await createLibrarySeries({
					rootIndex: rootIndex.value,
					directoryName: seriesName.value.trim(),
					season,
					...(seriesTitle.value.trim() ? { seriesProfile: { title: seriesTitle.value.trim() } } : {}),
				});
		for (const warning of result.warnings) {
			ElMessage.warning(warning);
		}
		props.dialog.confirm(result);
	} catch (err) {
		// 失败留在确认步骤：目录已存在 / 名称不合法 / 429 都能就地改
		error.value = err instanceof Error ? err.message : '创建失败';
		props.dialog.closable();
	} finally {
		status.offSubmitting();
	}
}

/** 步骤推进：第一步进入时触发一次当季检索，避免打开抽屉就发请求 */
/**
 * 步骤推进。
 *
 * 步骤 1 先过表单校验：目录名留空时按钮仍可点，点下去就地报「请填写季目录名」，
 * 比灰着按钮让用户自己猜要填什么更直接。校验失败时留在当前步骤。
 */
async function goNext() {
	if (step.value === 0) {
		if (!(await validateForm(step0Form.value))) {
			return;
		}
		step.value = 1;
		if (!status.searched) {
			runRangeSearch();
		}
		return;
	}
	step.value = 2;
}

/** 当前步骤能不能往下走（页脚按钮的禁用条件）：只挡「硬前提」，目录名交给校验 */
const canLeave = computed(() => (step.value === 0 ? canLeaveStep0.value : canLeaveStep1.value));

onMounted(() => {
	void loadRoots();
	void loadLocalImages();
});
</script>

<style scoped lang="scss" src="./create-entry.scss"></style>

<style lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

/**
 * 「精确时间」面板的外壳主题。
 *
 * 弹层挂在 `body` 上（teleport），`scoped` 匹配不到 `.el-popover.el-popper` 这一层，
 * 与 `DetailMetadata.vue` 的 `detail-metadata-popover` 同一套做法：
 * 面板内容（年份选择器、月份按钮）仍写在 scoped 的 `create-entry.scss` 里。
 */
body .el-popover.el-popper.precise-time-popper {
	padding: 10px;
	border-color: #{map.get(token.$theme, 'l-3')};
	background: map.get(token.$theme, 'd-5');
	box-shadow: 0 0 10px map.get(token.$theme, 'd-4');
}

/**
 * 系列目录名的候选弹层。
 *
 * 同样挂在 `body` 上，`scoped` 命不中；用 `popper-class` 限定，只影响本抽屉。
 *
 * 宽度与输入框一致（组件上开了 `fit-input-width`）：番剧名长短差别极大，
 * 放任宽度跟着最长那条走，弹层会一会儿宽一会儿窄，比截断更难扫读。
 */
body .el-autocomplete__popper.create-entry-suggestions {
	--el-bg-color-overlay: #{map.get(token.$theme, 'd-5')};
	border-color: map.get(token.$theme, 'l-3');
	background: map.get(token.$theme, 'd-5');

	.el-popper__arrow::before {
		border-color: map.get(token.$theme, 'l-3');
		background: map.get(token.$theme, 'd-5');
	}

	.el-autocomplete-suggestion__wrap {
		max-height: 272px;
		padding: 4px 0;
	}

	li {
		padding: 7px 12px;
		// Element 默认 34px 行高是为单行准备的；这里每个候选两行，按内容撑开
		line-height: 1.3;
		color: map.get(token.$theme, 'l-8');

		&:hover,
		&.highlighted {
			background-color: map.get(token.$theme, 'd-3');
			color: map.get(token.$theme, 'l-9');
		}
	}
}
</style>
