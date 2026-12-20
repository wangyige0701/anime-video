import { describe, expect, it } from 'vitest';
import { WebRoute } from '~shared/web-route-config';
import {
	ROUTE_TRANSITION_BACK,
	ROUTE_TRANSITION_FORWARD,
	isTabRoute,
	resolveRouteTransitionName,
} from '../../web/src/router/transition';

const matched = [{ path: '/' }];

describe('resolveRouteTransitionName', () => {
	const base = {
		from: { name: WebRoute.INDEX, path: '/', matched },
		to: { name: WebRoute.DETAIL, path: '/series/abc', matched },
		position: 2,
		previousPosition: 1,
		isMobile: true,
	};

	it('移动端从列表进入详情向前滑动', () => {
		expect(resolveRouteTransitionName(base)).toBe(ROUTE_TRANSITION_FORWARD);
	});

	it('历史序号回退时反向滑动（详情返回首页）', () => {
		expect(
			resolveRouteTransitionName({
				...base,
				from: { name: WebRoute.DETAIL, path: '/series/abc', matched },
				to: { name: WebRoute.INDEX, path: '/', matched },
				position: 1,
				previousPosition: 2,
			}),
		).toBe(ROUTE_TRANSITION_BACK);
	});

	it('桌面端与减少动效设置下不滑动', () => {
		expect(resolveRouteTransitionName({ ...base, isMobile: false })).toBe('');
		expect(resolveRouteTransitionName({ ...base, reducedMotion: true })).toBe('');
	});

	it('初始导航（没有来源记录）不滑动', () => {
		expect(resolveRouteTransitionName({ ...base, from: { path: '/', matched: [] }, previousPosition: null })).toBe(
			'',
		);
	});

	it('底部标签之间的切换不滑动，包括设置子路由', () => {
		expect(
			resolveRouteTransitionName({
				...base,
				from: { name: WebRoute.INDEX, path: '/', matched },
				to: { name: WebRoute.Collect, path: '/collect', matched },
				position: 1,
				previousPosition: 1,
			}),
		).toBe('');
		expect(
			resolveRouteTransitionName({
				...base,
				from: { name: 'SettingAppearance', path: '/setting/appearance', matched },
				to: { name: 'SettingPlayer', path: '/setting/player', matched },
				position: 2,
				previousPosition: 2,
			}),
		).toBe('');
	});

	it('从详情/搜索用 replace 跳到底部标签不滑动', () => {
		expect(
			resolveRouteTransitionName({
				...base,
				from: { name: WebRoute.DETAIL, path: '/series/abc', matched },
				to: { name: WebRoute.Setting, path: '/setting', matched },
				position: 2,
				previousPosition: 2,
			}),
		).toBe('');
	});

	it('搜索页用 replace 打开详情仍按前进滑动', () => {
		expect(
			resolveRouteTransitionName({
				...base,
				from: { name: WebRoute.SEARCH, path: '/search/abc', matched },
				position: 2,
				previousPosition: 2,
			}),
		).toBe(ROUTE_TRANSITION_FORWARD);
	});

	it('历史序号缺失时按前进处理，不丢动画', () => {
		expect(resolveRouteTransitionName({ ...base, position: null, previousPosition: null })).toBe(
			ROUTE_TRANSITION_FORWARD,
		);
	});

	it('设置子路由按底部标签识别', () => {
		expect(isTabRoute({ name: 'SettingAppearance', path: '/setting/appearance' })).toBe(true);
		expect(isTabRoute({ name: WebRoute.SEARCH, path: '/search/abc' })).toBe(false);
	});
});
