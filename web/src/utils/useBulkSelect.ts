/**
 * 列表多选与批量删除的状态机。
 *
 * 收藏页与历史页的管理功能完全一致（进入管理、勾选、全选、批量删除），
 * 差别只在删除动作本身，因此选择状态收在这里，页面只负责调用 API。
 *
 * 批量删除不可撤销，所以第二步走「两段式确认」：第一次点击只把按钮切成确认态，
 * 4 秒内再点一次才真正执行，超时自动复原。不用弹窗——本地数据的批量清理
 * 打断浏览的代价大于收益。
 */
import { useVueStatusRef } from 'status-ref/vue';
import { isUndefined } from '@wang-yige/utils';

/** 确认态自动复原的时间 */
const CONFIRM_TIMEOUT = 4000;

export function useBulkSelect() {
	/** 多选模式与「再点一次确认」都由 status 统一开关 */
	const status = useVueStatusRef('selecting', 'confirming');
	const selectedIds = ref<string[]>([]);
	let confirmTimer: ReturnType<typeof setTimeout> | undefined;

	const count = computed(() => selectedIds.value.length);

	function isSelected(id: string) {
		return selectedIds.value.includes(id);
	}

	function cancelConfirm() {
		if (!isUndefined(confirmTimer)) {
			clearTimeout(confirmTimer);
			confirmTimer = void 0;
		}
		status.offConfirming();
	}

	/** 切换单项；选择集合变了，之前的确认态就不再对应同一批数据 */
	function toggle(id: string) {
		selectedIds.value = isSelected(id)
			? selectedIds.value.filter((item) => item !== id)
			: [...selectedIds.value, id];
		cancelConfirm();
	}

	/** 全选 / 取消全选 */
	function toggleAll(ids: readonly string[]) {
		selectedIds.value = ids.length > 0 && count.value === ids.length ? [] : [...ids];
		cancelConfirm();
	}

	function start() {
		status.onSelecting();
		selectedIds.value = [];
		cancelConfirm();
	}

	function end() {
		status.offSelecting();
		selectedIds.value = [];
		cancelConfirm();
	}

	/**
	 * 请求批量删除。
	 *
	 * @returns 是否应当立即执行删除；第一次点击只会切到确认态并返回 false
	 */
	function requestRemove() {
		if (count.value === 0) {
			return false;
		}
		if (status.confirming) {
			cancelConfirm();
			return true;
		}
		status.onConfirming();
		confirmTimer = setTimeout(() => {
			confirmTimer = void 0;
			status.offConfirming();
		}, CONFIRM_TIMEOUT);
		return false;
	}

	onScopeDispose(cancelConfirm);

	return {
		status,
		selectedIds,
		count,
		isSelected,
		toggle,
		toggleAll,
		start,
		end,
		requestRemove,
	};
}
