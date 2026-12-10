/**
 * 目录名的「前端洗一遍」。
 *
 * 只在**自动填充与路径预览**时使用：服务端的 `normalizeEntryName()` 才是唯一裁判，
 * 它的报错带具体原因（非法字符、保留名、结尾点），比前端拦一道更清楚。
 * 这里存在的理由很朴素——条目名经常带 `:`、`／`、结尾的 `!` 与超长日文名，
 * 直接塞进输入框会让用户点了「创建」才看到报错，改起来要重走一遍搜索。
 *
 * 规则与服务端对齐的部分：NFKC、折叠空白、去掉 `/\:*?"<>|` 与控制字符、
 * 去开头点与结尾点/空格、Windows 保留名、80 字符上限。**不做的部分**：
 * 不替用户猜「重名怎么办」，也不算 id。
 */

/** Windows 保留名（忽略扩展名与大小写），`CON.txt` 同样不合法 */
const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** 非法字符：路径分隔符与 Windows 不允许的符号 → 换成空格（保留词间分隔） */
const ILLEGAL_CHARACTERS = /[/\\:*?"<>|]/g;

/**
 * 不可见字符：C0/C1 控制字符、零宽连接符、双向覆盖符、BOM。
 *
 * 这类字符**直接删掉而不是换成空格**：它们本来就不占视觉宽度，
 * 换成空格会在「进击\u200b的巨人」这种名字里凭空造出词间距。
 */
// eslint-disable-next-line no-control-regex
const INVISIBLE_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g;

/** 与服务端一致的长度上限：给 `.img` 与临时文件名留余量 */
export const ENTRY_NAME_MAX_LENGTH = 80;

/**
 * 把候选名洗成可提交的目录名；洗不出合法结果时返回空串（调用方留空并提示手填）。
 */
export function sanitizeEntryName(value: string): string {
	const normalized = value
		.normalize('NFKC')
		.replace(INVISIBLE_CHARACTERS, '')
		.replace(ILLEGAL_CHARACTERS, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		// 开头的点会让目录变成「点目录」，扫描直接跳过；结尾的点与空格会被 Windows 静默截断
		.replace(/^\.+/, '')
		.replace(/[. ]+$/, '');

	if (!normalized) {
		return '';
	}
	// 按码点截断，避免把 emoji / 代理对切成半个字符
	const clipped = Array.from(normalized)
		.slice(0, ENTRY_NAME_MAX_LENGTH)
		.join('')
		.replace(/[. ]+$/, '');
	if (!clipped) {
		return '';
	}
	return RESERVED_NAME.test(clipped) ? `${clipped}_` : clipped;
}

/**
 * 季目录名的**写法建议**（只进占位提示，不预填）。
 *
 * 曾经它是真正的默认值，但目录名是 id 的一部分、创建后不可改：预填一个「第 N 季」
 * 会让用户一路点到底、落下一个自己没看过的名字。现在只把最常见的写法摆进 placeholder，
 * 填不填、填什么由用户决定（与服务端「不猜」的约定一致）。
 */
export function suggestSeasonName(count: number) {
	return `第 ${count + 1} 季`;
}

/**
 * 绝对路径的最后一段 = 目录名。
 *
 * 季 DTO 的 `path` 是绝对路径（`I:\番剧\某动画\第 2 季`），而判重要比的是目录名。
 * 服务端手里存的本来就是目录名，所以只在客户端做这一次反解。
 */
export function directoryNameOfPath(path: string) {
	const segments = path.split(/[\\/]/).filter(Boolean);
	return segments[segments.length - 1] ?? '';
}

/**
 * 路径预览：`根目录 / 目录名`。
 *
 * 只做展示，不参与提交——提交的是目录名与 `rootIndex`，绝对路径由服务端拼。
 */
export function joinPathPreview(root: string, name: string) {
	if (!root) {
		return name;
	}
	if (!name) {
		return root;
	}
	const separator = root.includes('\\') ? '\\' : '/';
	return `${root.replace(/[\\/]+$/, '')}${separator}${name}`;
}

/**
 * 超长路径的中间省略：保留根与最后两段，中间折叠成 `…`。
 *
 * 抽屉窄（720px）、盘符路径长，直接换行会把「将创建」那一行撑成两三行；
 * 只截尾部又看不出建在哪个根下。保留「根 / … / 末两级」两头都有信息。
 */
export function ellipsisPath(value: string, max = 46): string {
	if (Array.from(value).length <= max) {
		return value;
	}
	const segments = value.replace(/[\\/]+$/, '').split(/[\\/]/);
	if (segments.length <= 2) {
		return `${Array.from(value)
			.slice(0, max - 1)
			.join('')}…`;
	}
	const head = segments[0];
	const tail = segments.slice(-2).join('/');
	const joined = `${head}/…/${tail}`;
	return Array.from(joined).length <= max ? joined : `…/${segments[segments.length - 1]}`;
}
