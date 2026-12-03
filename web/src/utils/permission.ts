import { computed, ref } from 'vue';
import type { PairingScope } from '~shared/pairing';
import { getPairingStatus, type PairingStatusView } from '@/api/pairing';
import { usePcOnly } from './device';

/**
 * 当前设备的管理权限。
 *
 * 服务端按配对 token 的 scope 决定能不能改数据，但只靠 403 兜底体验很差：只读设备
 * （用普通配对码配的手机 / 平板 / 另一台电脑）会把「编辑标题」「删除状态」「调整季顺序」
 * 这些入口全渲染出来，点一下才被拒。这里把服务端的判定搬到前端，只读时连入口都不给。
 *
 * 权限只由配对码决定，前端拿到的这份来自 `/pair/status`，**不参与任何校验**，
 * 真正的授权始终在服务端（`middlewares/local-only.ts`）。
 */

/**
 * `null` 表示还没拿到（请求未返回或失败）。
 *
 * 未知按「可管理」处理：本机访问恒为管理员，一次状态请求失败不该让电脑上的用户
 * 失去编辑入口；真没权限时服务端会拒绝，最多多一次 403 提示。
 */
const scope = ref<PairingScope | null>(null);

/**
 * 这台设备是否还没配对。
 *
 * `required` 来自服务端配置（是否开启配对校验），`paired` 是「本设备有没有有效 token」。
 * 两者任一未知都不拦截：请求失败时把用户挡在门外，比让他多看一次 403 糟糕得多。
 */
const required = ref(false);
const paired = ref<boolean | null>(null);

/** 该权限档位是否允许修改数据：只有明确拿到只读才拒绝 */
export function allowsManage(value: PairingScope | null) {
	return value !== 'read';
}

/** 由状态接口或测试更新当前权限 */
export function setPermissionScope(value: PairingScope | null) {
	scope.value = value;
}

/**
 * 是否需要先配对才能使用这台设备。
 *
 * 只在「服务端明确说开了配对校验，且本设备没有 token」时为真。未配对时业务请求一律 401，
 * 页面只会是一串红字弹窗，与其如此不如直接给配对入口与下载入口——手机用户本来就
 * 要先拿到安装包才能配对，网页端必须自己把这条路走通。
 */
export function usePairingGate() {
	return computed(() => required.value && paired.value === false);
}

let pending: Promise<void> | null = null;

function load() {
	return getPairingStatus()
		.then((view: PairingStatusView) => {
			required.value = view.required;
			paired.value = view.paired;
			// 关闭配对时局域网设备读到的是 `null`，但它们的业务请求本来就会被拒；
			// 本机读到的恒为 `admin`
			setPermissionScope(view.scope);
		})
		.catch(() => {
			// 保持未知（可编辑、不拦截），下次 `ensurePermission()` 重新拉
			pending = null;
		});
}

/**
 * 拉一次当前设备权限，重复调用只发一个请求。
 *
 * 在应用启动时调用：详情页与设置页都可能第一时间判断权限，等到那时再拉会先渲染出
 * 一批注定失败的入口然后再收起，闪一下比没有更难看。
 */
export function ensurePermission() {
	if (!pending) {
		pending = load();
	}
	return pending;
}

/** 是否有管理权限（不含设备形态判断） */
export function useCanManage() {
	return computed(() => allowsManage(scope.value));
}

/**
 * 当前设备能否编辑片库：电脑形态 **且** 有管理权限。
 *
 * 两个条件缺一不可，回答的是不同问题：手机即使配了管理码也不给编辑（屏幕小、
 * 输入麻烦，且这些操作本来是为电脑设计的）；电脑形态但只配对到只读权限同样不给。
 * 原先只判设备形态，于是只读设备上全是点了就 403 的按钮。
 */
export function useEditable() {
	const pcOnly = usePcOnly();
	return computed(() => pcOnly.value && allowsManage(scope.value));
}
