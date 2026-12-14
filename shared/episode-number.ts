/**
 * 从文件名解析集号的通用规则。
 *
 * 原本在 `integrations/bangumi/filenames.ts`，因为蜜柑的资源标题也要用同一套规则
 * （`[NC-Raws] 进击的巨人 - 08 (BIG5 1080p)` 这类命名）。按项目约定 integration 之间
 * 互不引用，先上移到 `server/src/utils/`；空集占位的文件名要能被它解析回来、服务端
 * 扫描时也靠它判断「这一集号是否已被文件覆盖」，所以最终放在 `shared/`。
 * **不要复制第二份正则**。
 *
 * 解析出的编号只用于**排序**和给模型当提示，不能当作官方集号：磁力原名里的 `- 00`
 * 可能是第 0 话，也可能只是发布组的编号习惯。归属判定一律交给模型。
 */

const RESOLUTION = /^(480|576|720|1080|1440|2160)p$/i;
const CODEC = /^(x|h)?26[45]$|^hevc$|^avc$/i;
const AUDIO = /^(aac|flac|opus|jp|jpn|jpsc|jpsc\+|chs|cht|gb|big5)$/i;

/** 分辨率、编码、音轨、年份、CRC 这类数字不是集号 */
function isNumberNoise(value: string, raw: string) {
	if (RESOLUTION.test(value) || CODEC.test(value) || AUDIO.test(value)) {
		return true;
	}
	if (/^\d{4}$/.test(raw) && Number(raw) >= 1900 && Number(raw) <= 2099) {
		return true;
	}
	return /^[0-9a-f]{8}$/i.test(raw) && /[a-f]/i.test(raw);
}

/**
 * 从文件名（或资源标题）解析集号，解析不到返回 undefined。
 *
 * 只负责「取出文件里的编号」，不保证等于官方集号。
 *
 * 规则按可靠性从高到低排列：标准 SxxEyy → 「第 N 话」→ 方括号/圆括号编号 →
 * 「 - N」→ 前缀编号。前缀编号这条同时覆盖了 `00-特别篇.mp4` 这种第 0 话，
 * 因此不能只认空格分隔，`-` 也算分隔符。
 */
export function parseEpisodeNumber(fileName: string): number | undefined {
	const name = fileName.replace(/\.[^.]+$/, '');
	const rules = [
		/\bS\d{1,2}\s*E(?:P)?\s*(\d{1,4})\b/i,
		/[第]\s*(\d{1,4})\s*[话話集回]/,
		/[（(\[]\s*(\d{1,4})(?:v\d)?\s*[)）\]]/g,
		/\s-\s*(\d{1,4})(?:v\d)?(?:\s|$)/,
	];
	for (const rule of rules) {
		if (rule.global) {
			for (const match of name.matchAll(rule)) {
				if (!isNumberNoise(match[1]!, match[1]!)) {
					return Number(match[1]);
				}
			}
			continue;
		}
		const match = name.match(rule);
		if (match && !isNumberNoise(match[1]!, match[1]!)) {
			return Number(match[1]);
		}
	}
	const bare = name.match(/^(\d{1,4})(?:v\d)?(?:[\s.\-_]|$)/);
	if (bare && !isNumberNoise(bare[1]!, bare[1]!)) {
		return Number(bare[1]);
	}
	return void 0;
}

/**
 * 集数标签：单集是 `1`，合并集是 `1-3`，没有集号返回空串。
 *
 * 只负责拼展示文案，序号的合法性（结束值必须大于起始值）由数据层归一化时收口，
 * 这里再判一次是为了让手工改过的库文件也不会拼出 `3-1`。
 */
export function formatEpisodeRange(start?: number, end?: number) {
	if (typeof start !== 'number') {
		return '';
	}
	return typeof end === 'number' && end > start ? `${start}-${end}` : String(start);
}
