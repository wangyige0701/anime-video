/**
 * 集类型标记：正片（无标记）、特别篇、OVA、OAD 与用户自定义文案。
 *
 * 落库字段，供详情页标注、播放器标题区与同步写回使用。`main` 表示「不设标记」，
 * 其余值既是预设（`special` / `ova` / `oad`）也可以是用户输入的短文案。
 * 历史数据没有该字段时按 `main` 处理，因此读取侧必须容忍缺省，不能把 undefined
 * 当成第三种类型。
 */
export type PresetEpisodeKind = 'special' | 'ova' | 'oad';

/** `(string & {})` 保留预设值的字面量补全，同时允许自定义文案 */
export type EpisodeKind = 'main' | PresetEpisodeKind | (string & {});

/** 无标记（正片）的落库值 */
export const EPISODE_KIND_MAIN = 'main';

/** 自定义标记的长度上限；同时用于接口校验与输入框 maxlength */
export const EPISODE_KIND_MAX_LENGTH = 20;

/** 可一键选择的预设标记；自定义文案直接存文本 */
export const episodeKinds: ReadonlyArray<{ value: PresetEpisodeKind; label: string }> = [
	{ value: 'special', label: '特别篇' },
	{ value: 'ova', label: 'OVA' },
	{ value: 'oad', label: 'OAD' },
];

const presetValues = new Map<string, PresetEpisodeKind>(episodeKinds.map((item) => [item.value, item.value]));
/** 中文预设文案也归一成对应值：用户手输「特别篇」应与点预设得到同一个标记 */
const presetLabels = new Map<string, PresetEpisodeKind>(
	episodeKinds.map((item) => [item.label.toLowerCase(), item.value]),
);

/** 明确表示「无标记」的输入；`unmatched` 是预览占位，不算合法落库值 */
const LOOSE_MAIN_VALUES = new Set([EPISODE_KIND_MAIN, '正片']);

/**
 * 归一化集类型标记。
 *
 * - 非字符串、空串、`main`、`正片` 与预览里表示「未匹配」的 `unmatched` 都归为 `main`；
 * - 预设值不区分大小写（`OVA` → `ova`），中文预设文案（`特别篇`）也归一成对应值，
 *   这样界面与同步比较不会因为大小写或输入方式抖动；
 * - 其余文案折叠连续空白并截到长度上限，作为自定义标记保留。
 */
export function normalizeEpisodeKind(value: unknown): EpisodeKind {
	if (typeof value !== 'string') {
		return EPISODE_KIND_MAIN;
	}
	const text = value.replace(/\s+/g, ' ').trim();
	if (!text) {
		return EPISODE_KIND_MAIN;
	}
	const lower = text.toLowerCase();
	if (lower === EPISODE_KIND_MAIN || lower === 'unmatched' || lower === '正片') {
		return EPISODE_KIND_MAIN;
	}
	const preset = presetValues.get(lower) ?? presetLabels.get(lower);
	if (preset) {
		return preset;
	}
	return text.slice(0, EPISODE_KIND_MAX_LENGTH);
}

/** 读取与校验用：去空白后是同一种有效标记（`main` 也算合法） */
export function isEpisodeKind(value: unknown): value is EpisodeKind {
	if (typeof value !== 'string') {
		return false;
	}
	const text = value.trim();
	if (!text || text.length > EPISODE_KIND_MAX_LENGTH) {
		return false;
	}
	const normalized = normalizeEpisodeKind(text);
	return normalized !== EPISODE_KIND_MAIN || LOOSE_MAIN_VALUES.has(text.toLowerCase());
}

/** 界面展示文案：正片/无标记返回空串，预设返回固定文案，自定义原样展示 */
export function episodeKindLabel(value: unknown): string {
	const kind = normalizeEpisodeKind(value);
	if (kind === EPISODE_KIND_MAIN) {
		return '';
	}
	const preset = presetValues.get(kind);
	if (preset) {
		return episodeKinds.find((item) => item.value === preset)?.label ?? kind;
	}
	return kind;
}
