import { describe, expect, it } from 'vitest';
import { WebRoute } from '~shared/web-route-config';
import { viewKeyOf } from '../../web/src/router/view-key';

describe('viewKeyOf', () => {
	it('系列详情按 seriesId 区分，改名不改变 key', () => {
		const first = viewKeyOf({ name: WebRoute.DETAIL, params: { seriesId: 'a'.repeat(32), name: '旧名' } });
		const renamed = viewKeyOf({ name: WebRoute.DETAIL, params: { seriesId: 'a'.repeat(32), name: '新名' } });
		const other = viewKeyOf({ name: WebRoute.DETAIL, params: { seriesId: 'b'.repeat(32), name: '旧名' } });
		expect(first).toBe(`detail:${'a'.repeat(32)}`);
		expect(renamed).toBe(first);
		expect(other).not.toBe(first);
	});

	it('季详情按 seasonId 区分，末段标题纠正不触发重建', () => {
		const first = viewKeyOf({ name: WebRoute.SEASON, params: { seasonId: 'c'.repeat(32), name: '季' } });
		const corrected = viewKeyOf({ name: WebRoute.SEASON, params: { seasonId: 'c'.repeat(32), name: '正片' } });
		const other = viewKeyOf({ name: WebRoute.SEASON, params: { seasonId: 'd'.repeat(32), name: '季' } });
		expect(first).toBe(`season:${'c'.repeat(32)}`);
		expect(corrected).toBe(first);
		expect(other).not.toBe(first);
	});

	it('其他页面不设 key，首页 keep-alive 行为不变', () => {
		expect(viewKeyOf({ name: WebRoute.INDEX, params: {} })).toBeUndefined();
		expect(viewKeyOf({ name: WebRoute.SEARCH, params: { keyword: 'abc' } })).toBeUndefined();
		expect(viewKeyOf({ params: {} })).toBeUndefined();
	});
});
