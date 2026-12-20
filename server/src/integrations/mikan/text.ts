/**
 * 蜜柑文本的净化、XML 实体解码与标题组名前缀提取。
 *
 * 特殊字符一律用码位常量判断（方括号、全角括号、空白、控制与双向覆写字符），不在源码里
 * 写长得相似的字符字面量或正则：这样既不会被全角/半角相似字符骗过，也能一眼看清认了
 * 哪些码位。这里只做纯文本层处理，不拼 HTML。
 */

/** XML 预定义实体与数字引用；`processEntities: false` 后由本模块解一次，不递归 */
const XML_ENTITY_PATTERN = /&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi;

const NAMED_XML_ENTITIES: Readonly<Record<string, string>> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
};

const CODE_LINE_FEED = 0x0a;
const CODE_CARRIAGE_RETURN = 0x0d;
const CODE_SPACE = 0x20;
const CODE_DEL = 0x7f;
const CODE_C1_END = 0x9f;
const CODE_NBSP = 0xa0;
const CODE_OGHAM_SPACE = 0x1680;
const CODE_ARABIC_LETTER_MARK = 0x061c;
const CODE_EN_QUAD = 0x2000;
const CODE_HAIR_SPACE = 0x200a;
const CODE_ZERO_WIDTH_SPACE = 0x200b;
const CODE_LRM = 0x200e;
const CODE_RLM = 0x200f;
const CODE_LINE_SEPARATOR = 0x2028;
const CODE_PARAGRAPH_SEPARATOR = 0x2029;
const CODE_LRE = 0x202a;
const CODE_RLO = 0x202e;
const CODE_NARROW_NBSP = 0x202f;
const CODE_MEDIUM_MATHEMATICAL_SPACE = 0x205f;
const CODE_LRI = 0x2066;
const CODE_PDI = 0x2069;
const CODE_IDEOGRAPHIC_SPACE = 0x3000;
const CODE_BOM = 0xfeff;
const CODE_OPEN_SQUARE = 0x5b;
const CODE_CLOSE_SQUARE = 0x5d;
const CODE_OPEN_LENTICULAR = 0x3010;
const CODE_CLOSE_LENTICULAR = 0x3011;

/** 与 ECMAScript `\s` 一致的空白码位（含行/段分隔符与 BOM） */
export function isWhitespaceCodePoint(codePoint: number): boolean {
	if (codePoint === CODE_SPACE || codePoint === CODE_NBSP || codePoint === CODE_OGHAM_SPACE) {
		return true;
	}
	if (codePoint >= 0x09 && codePoint <= CODE_LINE_FEED) {
		return true;
	}
	if (codePoint >= 0x0b && codePoint <= CODE_CARRIAGE_RETURN) {
		return true;
	}
	if (codePoint >= CODE_EN_QUAD && codePoint <= CODE_HAIR_SPACE) {
		return true;
	}
	return (
		codePoint === CODE_LINE_SEPARATOR ||
		codePoint === CODE_PARAGRAPH_SEPARATOR ||
		codePoint === CODE_NARROW_NBSP ||
		codePoint === CODE_MEDIUM_MATHEMATICAL_SPACE ||
		codePoint === CODE_IDEOGRAPHIC_SPACE ||
		codePoint === CODE_BOM
	);
}

/** C0/C1 控制字符与双向覆写/隔离符：纯文本展示前一律换成空格 */
function isUnsafeFormatCodePoint(codePoint: number): boolean {
	if (codePoint <= 0x1f || (codePoint >= CODE_DEL && codePoint <= CODE_C1_END)) {
		return true;
	}
	if (codePoint === CODE_ARABIC_LETTER_MARK || codePoint === CODE_LRM || codePoint === CODE_RLM) {
		return true;
	}
	if (codePoint === CODE_ZERO_WIDTH_SPACE) {
		return true;
	}
	return (codePoint >= CODE_LRE && codePoint <= CODE_RLO) || (codePoint >= CODE_LRI && codePoint <= CODE_PDI);
}

function isBracketCodePoint(codePoint: number): boolean {
	return (
		codePoint === CODE_OPEN_SQUARE ||
		codePoint === CODE_CLOSE_SQUARE ||
		codePoint === CODE_OPEN_LENTICULAR ||
		codePoint === CODE_CLOSE_LENTICULAR
	);
}

function advanceCodePoint(codePoint: number): number {
	return codePoint > 0xffff ? 2 : 1;
}

export interface PlainTextOptions {
	/**
	 * 是否解码 XML 实体；默认 true。
	 *
	 * RSS 的 XML 关闭了实体展开，文本里还留着 `&amp;` 之类，需要解码一次；HTML 已由
	 * `parse5` 解码，再解一次会把组名里本来就是字面量的 `&amp;` 解坏，必须传 false。
	 */
	decodeEntities?: boolean;
}

/**
 * 外部文本的净化。
 *
 * 解码 XML 实体（可选）→ 去掉控制字符、双向覆写/隔离符与零宽空格（替换为分隔空白）→
 * 折叠空白并按 **Unicode 码位**截断。只做纯文本层净化，不是 HTML 转义；这些字符串在
 * 项目里只作为纯文本渲染（模板插值），从不拼进 HTML。
 */
export function plainText(value: string, maxLength = 300, options: PlainTextOptions = {}): string {
	const source = options.decodeEntities === false ? value : decodeXmlEntities(value);
	const output: string[] = [];
	let pendingSpace = false;
	for (const char of source) {
		const codePoint = char.codePointAt(0)!;
		if (isUnsafeFormatCodePoint(codePoint) || isWhitespaceCodePoint(codePoint)) {
			if (output.length > 0) {
				pendingSpace = true;
			}
			continue;
		}
		if (pendingSpace) {
			if (output.length >= maxLength) {
				break;
			}
			output.push(' ');
			pendingSpace = false;
		}
		if (output.length >= maxLength) {
			break;
		}
		output.push(char);
	}
	return output.join('');
}

/**
 * XML 预定义实体与数字引用的解码。
 *
 * 只认 `&amp; &lt; &gt; &quot; &apos;` 与 `&#nn;` / `&#xhh;`，**不递归展开**：外部 XML 里
 * 自定义实体一律当普通文本。数字引用拒绝 0、超出 Unicode 上限以及代理区码位
 * （`0xD800~0xDFFF`），避免生成无法正常显示的孤立代理项。
 */
export function decodeXmlEntities(value: string): string {
	return value.replace(XML_ENTITY_PATTERN, (entity) => {
		const body = entity.slice(1, -1);
		if (body.charCodeAt(0) === 0x23) {
			const hexMarker = body.charCodeAt(1);
			const isHex = hexMarker === 0x78 || hexMarker === 0x58;
			const codePoint = Number.parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10);
			return isValidXmlCodePoint(codePoint) ? String.fromCodePoint(codePoint) : entity;
		}
		return NAMED_XML_ENTITIES[body.toLowerCase()] ?? entity;
	});
}

function isValidXmlCodePoint(codePoint: number): boolean {
	return (
		Number.isInteger(codePoint) &&
		codePoint > 0 &&
		codePoint <= 0x10ffff &&
		!(codePoint >= 0xd800 && codePoint <= 0xdfff)
	);
}

/** 组名前缀的合法长度上限（按码位计，含 40） */
const MAX_GROUP_NAME_LENGTH = 40;

/**
 * 标题首段的字幕组前缀；没有前缀、形态不完整或超长时返回空串。
 *
 * 用逐字符状态机扫描，不用正则跨段匹配：
 * - 跳过开头空白后，只认 `[` 或 `【`（按码位），只认与之同种的闭括号 `]` / `】`；
 * - 组名片段内出现任何括号、或超过 40 个码位即中止：`[35[恋爱的名侦探 ]` 这种缺右括号的
 *   集号不会被一路匹配到后面的 `]`，把 `35[恋爱的名侦探` 当成组名；
 * - **缺左括号（如 `FSD粉羽社】…`）与未闭合都不猜**，返回空串；这类条目的归属由按组
 *   RSS 的结构化分组给出，不靠标题文案；
 * - 输入按**已解码的标题文本**处理，这里不再解 XML 实体（避免二次解码）；空组名（`[]`）
 *   返回空串。
 *
 * 返回空串有明确语义：「没有可用的标题前缀」，调用方据此决定不填 `groupName`。
 */
export function groupPrefixOf(title: string): string {
	let index = 0;
	while (index < title.length) {
		const codePoint = title.codePointAt(index)!;
		if (!isWhitespaceCodePoint(codePoint)) {
			break;
		}
		index += advanceCodePoint(codePoint);
	}
	const open = title.codePointAt(index);
	const close =
		open === CODE_OPEN_SQUARE ? CODE_CLOSE_SQUARE : open === CODE_OPEN_LENTICULAR ? CODE_CLOSE_LENTICULAR : 0;
	if (!close) {
		return '';
	}
	// 两种开括号都在 BMP，占 1 个 UTF-16 单元
	index += 1;
	const start = index;
	let length = 0;
	while (index < title.length) {
		const codePoint = title.codePointAt(index)!;
		if (codePoint === close) {
			const inner = title.slice(start, index);
			return inner ? plainText(inner, MAX_GROUP_NAME_LENGTH, { decodeEntities: false }) : '';
		}
		if (isBracketCodePoint(codePoint) || length >= MAX_GROUP_NAME_LENGTH) {
			return '';
		}
		index += advanceCodePoint(codePoint);
		length++;
	}
	return '';
}
