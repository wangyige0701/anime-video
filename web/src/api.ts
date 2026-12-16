import type { Response } from '~types/response';
import { SERVER_URL } from '~shared/server-route-config';
import { CSRF_HEADER } from '~shared/csrf';
import { AxiosRequest, axios } from 'axios-useful';
import { isBoolean, isNumber } from '@wang-yige/utils';
import { getApiErrorMessage } from '@/utils/apiError';
import { markUnpaired } from '@/utils/pairingState';
import { getCsrfToken, isSafeMethod } from '@/utils/csrf';

/**
 * 全局请求实例。
 *
 * `single` 是接口层的并发策略，三种语义：
 *
 * - `PREV`：同路径前一个请求未完成时，**新的被拒绝**。写操作使用，避免连点、连拖
 *   把同一份数据写多遍；
 * - `NEXT`：新的请求到来时**中断旧的**，只保留最新结果。分页表格、切换筛选条件这类
 *   「每次都要展示最新数据」的查询使用，防止先发后到的旧响应覆盖新数据；
 * - `QUEUE`（默认）：请求全部有效，依次执行，不丢弃任何一个。
 *
 * `withCredentials`：接口与页面不同端口，设备配对后的 token 以同站 cookie 承载，
 * 跨源请求必须显式允许携带凭证，否则局域网设备会一直是「未配对」。
 *
 * 本项目目前只有写操作显式设置了 `PREV`。分页列表不存在同路径多请求并发的情况，
 * 所以没有 `NEXT` 的使用点；其余请求不设置 `single`，走默认 `QUEUE` 即可——
 * 没有批量请求时也不需要显式关闭。
 */
export const API = new AxiosRequest(SERVER_URL, { withCredentials: true });

/**
 * 写操作补上 CSRF 令牌。
 *
 * 令牌来自页面里的 meta（见 `utils/csrf.ts`），不需要先请求接口；只读请求不加，
 * 免得首屏的一堆 GET 都挂一个用不上的头。
 *
 * 失效时不静默重试：页面里的令牌不会自己变新，重试只会再失败一次。服务端返回的
 * 403 文案就是「请刷新页面后重试」，由统一错误提示弹出。
 */
API.interceptors.request.use((config) => {
	if (!isSafeMethod(config.method)) {
		const token = getCsrfToken();
		if (token) {
			config.headers.set(CSRF_HEADER, token);
		}
	}
	return config;
});

API.interceptors.response.use(
	(response) => {
		const data = response.data as Response<any>;
		if (isNumber(data.code) && isBoolean(data.success)) {
			if (data.success) {
				return data.data as any;
			}
			throw new Error(data.message);
		}
		return data;
	},
	(error) => {
		// 主动取消不算失败：翻页、重发请求都会走到这里，提示反而干扰操作
		if (error instanceof axios.CanceledError) {
			throw error;
		}
		// 服务端返回 401 表示本机 token 已失效（撤销、重置或 cookie 丢失）。直接把设备
		// 标记为未配对，配对页会接管界面；不必等用户刷新或重启应用才看到配对入口。
		// 文案也不再逐个弹：配对页本身已经说明了原因，继续弹只会盖住输入框。
		const status = (error as { response?: { status?: unknown } } | null)?.response?.status;
		const unauthorized = status === 401;
		if (unauthorized) {
			markUnpaired();
		}
		// 文案统一在 utils/apiError 里决定，避免把 axios 的英文原文弹给用户。
		// `silentError` 留给「错误由调用方就地展示」的请求（如配对页的内联提示），
		// 否则同一条原因会弹两次：一次浮层、一次表单里。
		const silent = (error as { config?: { silentError?: boolean } } | null)?.config?.silentError;
		const message = silent || unauthorized ? '' : getApiErrorMessage(error);
		if (message) {
			ElMessage.error(message);
		}
		throw error;
	},
);
