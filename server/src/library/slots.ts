/**
 * 空集占位文件的命名。
 *
 * 占位存在的唯一目的，是让「先有位置、后填内容」成为可能：用户点「第 5 集」那一行去上传
 * 或下载，文件必须**落到第 5 集**，而不是随便变成一集。所以文件名由**占位**生成，不由
 * 下载器/用户给的名字决定——生成的名字能被 `parseEpisodeNumber()` 解回同一个集号，
 * 落位后再用这个名字反查集，绑定就是确定的。
 *
 * 反过来，如果沿用下载文件的原名，`[组名] 作品 - 00 [1080p].mkv` 这类命名会被解析成
 * 第 0 话，占位与集就对不上，用户会看到「第 5 集还是空的，却多出一集第 0 话」。
 */
import path from 'node:path';
import { isUndefined } from '@wang-yige/utils';
import { parseEpisodeNumber } from '~shared/episode-number';
import type { Season } from '~server/data/season';
import { normalizeEntryName, MAX_ENTRY_NAME_LENGTH } from './names';

/** Windows 非法字符与不可见字符：官方标题里偶尔会有全角符号、零宽空格 */
const FORBIDDEN = /[\\/:*?"<>|]/g;
const INVISIBLE = /[\u0000-\u001f\u007f\u200b-\u200f\ufeff\u202a-\u202e\u2066-\u2069]/g;
/** 标题在文件名里的长度上限：剩下的位置留给「第 NN 集」前缀与扩展名 */
const TITLE_MAX = 60;

/** 集号写成两位（第 0 话是 `00`），排序与肉眼都对得上 */
function slotNumberLabel(number: number) {
	return String(number).padStart(2, '0');
}

/**
 * 占位的文件名（含扩展名）。
 *
 * `extension` 来自用户选的文件或下载到的文件，其余部分全部由占位决定。
 * 结尾统一过 `normalizeEntryName()`：长度、结尾点空格、保留名这些规则只维护一份。
 */
export function slotTargetName(slot: { number: number; title: string }, extension: string) {
	const prefix = `第 ${slotNumberLabel(slot.number)} 集`;
	const title = slot.title
		.normalize('NFKC')
		.replace(FORBIDDEN, ' ')
		.replace(INVISIBLE, '')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, TITLE_MAX)
		.replace(/[. ]+$/g, '');

	// 没有扩展名时按 `.mp4` 兜底：落位后必须是一个能被扫描登记的普通视频文件
	const normalizedExtension = extension ? (extension.startsWith('.') ? extension : `.${extension}`) : '.mp4';
	const stem = title ? `${prefix} ${title}` : prefix;
	// 扩展名超长（理论上不会）时优先保住集号前缀，截的是扩展名
	const room = MAX_ENTRY_NAME_LENGTH - [...normalizedExtension].length;
	const chars = [...stem];
	const safeStem =
		chars.length > room
			? chars
					.slice(0, Math.max(0, room))
					.join('')
					.replace(/[. ]+$/g, '')
			: stem;

	return normalizeEntryName(`${safeStem}${normalizedExtension}`);
}

/** 从用户给的文件名取扩展名（小写），取不到时按 `.mp4` 兜底 */
export function extensionOf(fileName: string) {
	const extension = path.extname(fileName).toLowerCase();
	return extension || '.mp4';
}

/**
 * 这一季里「已经被文件覆盖」的集号。
 *
 * 与扫描时的占位清理同一判据：文件名的集号能解析出来就算覆盖。解析不出的文件
 * （特别篇、合集）不会误伤任何占位。
 */
export async function coveredEpisodeNumbers(season: Season): Promise<Set<number>> {
	const covered = new Set<number>();
	for (const episode of await season.episodes) {
		const number = parseEpisodeNumber(episode.getEpisodeName());
		if (!isUndefined(number)) {
			covered.add(number);
		}
	}
	return covered;
}
