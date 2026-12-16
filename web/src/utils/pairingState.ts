import { ref } from 'vue';
import type { PairingScope } from '~shared/pairing';

/**
 * 当前设备的配对状态。
 *
 * 单独放在这个没有业务依赖的模块里，是因为请求拦截器（`api.ts`）在收到 401 时也要把
 * 设备标记为未配对；如果状态继续留在 `utils/permission.ts`，`permission -> api/pairing ->
 * api -> permission` 会形成循环依赖。
 *
 * 三个值的语义与 `permission.ts` 一致：
 * - `required`：服务端是否开启配对校验；
 * - `paired`：本设备有没有有效 token；`null` 表示还没拿到；
 * - `scope`：当前 token 的权限档位，`null` 表示未知或未配对。
 */
export const pairRequired = ref(false);
export const pairPaired = ref<boolean | null>(null);
export const pairScope = ref<PairingScope | null>(null);

/**
 * 服务端返回 401：本设备的 token 已失效（被撤销、服务端配对文件被清或本地 cookie 丢失）。
 *
 * 立刻把设备标为未配对，让 `PairingGate` 接管界面；不刷新页面也能重新输入配对码。
 * 这不是权限提升——服务端仍是唯一裁判，这里只是把「需要重新配对」提前告诉用户。
 */
export function markUnpaired() {
	pairRequired.value = true;
	pairPaired.value = false;
	pairScope.value = null;
}

/** 仅测试与状态初始化使用：重置成「未知」，不拦截界面 */
export function resetPairingState() {
	pairRequired.value = false;
	pairPaired.value = null;
	pairScope.value = null;
}
