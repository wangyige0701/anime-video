import { Status } from '~shared/http-status';
import { ApiError } from '~server/src/error';

/** 目录名长度上限：给 `.img` 与临时文件名留余量，避免 Windows MAX_PATH 溢出 */
export const MAX_ENTRY_NAME_LENGTH = 80;

/** Windows 上不允许出现在文件名里的字符（`/ \` 同时是路径分隔符，先挡掉路径穿越） */
const FORBIDDEN_CHARACTERS = /[\\/:*?"<>|]/;
/** 控制字符、零宽字符与 RTL 覆盖字符：肉眼不可见，会让「同名」变得不可判断 */
const INVISIBLE_CHARACTERS = /[\u0000-\u001f\u007f\u200b-\u200f\ufeff\u202a-\u202e\u2066-\u2069]/;
/** Windows 保留设备名（含 `CONIN$` / `CONOUT$`）。比较的是「第一个点之前、去掉结尾空白」的部分 */
const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9]|conin\$|conout\$)$/i;

function reject(reason: string): never {
	const message = `目录名不可用：${reason}`;
	throw new ApiError(Status.Failed, message, message);
}

/**
 * 目录名策略（新建系列 / 新建季 / 上传文件名的唯一校验入口）。
 *
 * 规则顺序固定：
 * 1. NFKC 归一化（全角斜杠 `／`、全角冒号 `：` 会先变成 ASCII 再被判非法）→ trim → 折叠连续空白；
 * 2. 拒绝空串、`.`、`..`、以 `.` 开头的名字（扫描会跳过点目录，建出来就是"隐身"的）；
 * 3. 拒绝路径分隔符与 Windows 非法字符、控制/零宽/RTL 覆盖字符；
 * 4. 拒绝 Windows 保留名；
 * 5. 去掉结尾的点与空格（Windows 会静默截断，导致"看起来同名但不是同一个目录"）；
 * 6. 长度上限 80 个字符。
 *
 * 返回**规范化结果，调用方必须用它拼路径**，不要再用原始输入。
 */
export function normalizeEntryName(input: string): string {
	if (typeof input !== 'string') {
		return reject('必须是字符串');
	}
	let name = input.normalize('NFKC').trim().replace(/\s+/g, ' ');

	if (!name) {
		return reject('不能为空');
	}
	if (name === '.' || name === '..') {
		return reject('不能是 . 或 ..');
	}
	if (name.startsWith('.')) {
		return reject('不能以点开头（点目录会被扫描跳过）');
	}
	if (FORBIDDEN_CHARACTERS.test(name)) {
		return reject('不能包含 / \\ : * ? " < > |');
	}
	if (INVISIBLE_CHARACTERS.test(name)) {
		return reject('不能包含控制字符或不可见字符');
	}

	// Windows 会静默去掉结尾的点与空格，导致目录名与用户看到的不一致
	name = name.replace(/[. ]+$/g, '');
	if (!name || name === '.' || name === '..') {
		return reject('去掉结尾的点与空格后为空');
	}
	// 保留名的判定看「第一个点之前的部分」：`CON.txt`、`CON .txt`、`CON.` 在 Windows 上
	// 都被当成设备 `CON`（点前的空格同样会被忽略），只按整名匹配会漏掉后两种
	const stem = name.split('.')[0]!.replace(/\s+$/g, '');
	if (RESERVED_NAMES.test(stem)) {
		return reject('是 Windows 保留名（CON/PRN/AUX/NUL/COM1-9/LPT1-9/CONIN$/CONOUT$）');
	}
	if ([...name].length > MAX_ENTRY_NAME_LENGTH) {
		return reject(`不能超过 ${MAX_ENTRY_NAME_LENGTH} 个字符`);
	}
	return name;
}

/** 名称是否可用（不抛错版本，供前端提示或批量校验使用） */
export function isValidEntryName(input: string) {
	try {
		normalizeEntryName(input);
		return true;
	} catch {
		return false;
	}
}
