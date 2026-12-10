import { Status } from '~shared/http-status';
import { ApiError } from '~server/src/error';
import { checkEntryName, MAX_ENTRY_NAME_LENGTH } from '~shared/entry-name';

/**
 * 目录名策略（新建系列 / 新建季 / 上传文件名的唯一校验入口）。
 *
 * 规则本体在 `shared/entry-name.ts`：前端表单也要在提交前报同一句话，
 * 两处各写一份必然分叉（服务端拒了、前端却显示通过）。
 * 这里只负责把不合法原因包成 `ApiError`。
 */
export { MAX_ENTRY_NAME_LENGTH } from '~shared/entry-name';

function reject(reason: string): never {
	const message = `目录名不可用：${reason}`;
	throw new ApiError(Status.Failed, message, message);
}

/** 校验并归一化目录名；返回**规范化结果，调用方必须用它拼路径** */
export function normalizeEntryName(input: string): string {
	const checked = checkEntryName(input);
	if ('error' in checked) {
		reject(checked.error);
	}
	return checked.value;
}

/** 名称是否可用（不抛错版本，供前端提示或批量校验使用） */
export function isValidEntryName(input: string) {
	return 'value' in checkEntryName(input);
}
