import { describe, expect, it } from 'vitest';
import {
	readBangumiSearchPreferences,
	saveBangumiSearchPreferences,
} from '../../web/src/utils/bangumiSearchPreferences';

function storage() {
	const items = new Map<string, string>();
	return {
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => {
			items.set(key, value);
		},
	};
}

describe('每个系列的 Bangumi 检索偏好', () => {
	it('仅恢复同一系列的页数、关键词与提示词', () => {
		const local = storage();
		saveBangumiSearchPreferences(
			'a',
			{ searchPages: 3, memberKeywords: ['续作'], customKeywords: ['剧场版'], matchHint: '第二季' },
			local,
		);
		expect(readBangumiSearchPreferences('a', local)).toEqual({
			searchPages: 3,
			memberKeywords: ['续作'],
			customKeywords: ['剧场版'],
			matchHint: '第二季',
		});
		expect(readBangumiSearchPreferences('b', local)).toEqual({
			searchPages: 1,
			memberKeywords: [],
			customKeywords: [],
			matchHint: '',
		});
	});

	it('损坏或越界的本地记录回退安全默认值', () => {
		const local = storage();
		local.setItem('anime-video:bangumi-search:a', '{');
		expect(readBangumiSearchPreferences('a', local).searchPages).toBe(1);
		local.setItem(
			'anime-video:bangumi-search:a',
			JSON.stringify({ searchPages: 99, memberKeywords: false, customKeywords: [1], matchHint: 3 }),
		);
		expect(readBangumiSearchPreferences('a', local)).toEqual({
			searchPages: 1,
			memberKeywords: [],
			customKeywords: [],
			matchHint: '',
		});
	});
});
