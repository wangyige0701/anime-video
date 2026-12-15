import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BangumiSubjectRequest } from '~server/src/integrations/bangumi/sync';

/**
 * 条目请求记录。
 *
 * 预览面板要展示所有被请求条目的原始详情与剧集，不只是当前季最终采用的条目：
 * `loadSubjects()` 必须把每次成功与失败的请求都交给回调。
 */

const getSubject = vi.fn();
const getSubjectEpisodes = vi.fn();

vi.mock('~server/src/integrations/bangumi/client', () => ({ getSubject, getSubjectEpisodes }));
vi.mock('~server/src/integrations/bangumi/config', () => ({
	getBangumiConfig: async () => ({ concurrency: 2 }),
}));

const { loadSubjects } = await import('~server/src/integrations/bangumi/sync');

beforeEach(() => {
	getSubject.mockReset();
	getSubjectEpisodes.mockReset();
});

describe('loadSubjects 原始请求记录', () => {
	it('成功时记录完整详情与全部原始剧集', async () => {
		const detail = { id: 1, name: '某动画', name_cn: '某动画 中文', type: 2, platform: 'TV' };
		const episodes = [{ id: 11, subject_id: 1, type: 0, sort: 1, ep: 1, name: '', name_cn: '第1话', airdate: '' }];
		getSubject.mockResolvedValue(detail);
		getSubjectEpisodes.mockResolvedValue(episodes);
		const requests: BangumiSubjectRequest[] = [];

		const loaded = await loadSubjects([1], (request) => requests.push(request));

		expect(loaded.details.get(1)).toBe(detail);
		expect(loaded.episodes.get(1)).toBe(episodes);
		expect(requests).toEqual([{ subjectId: 1, ok: true, detail, episodes }]);
	});

	it('条目不存在时记录失败并抛出', async () => {
		getSubject.mockResolvedValue(null);
		const requests: BangumiSubjectRequest[] = [];

		await expect(loadSubjects([2], (request) => requests.push(request))).rejects.toThrow('不存在');
		expect(requests).toEqual([
			{ subjectId: 2, ok: false, error: 'Bangumi 条目 2 不存在', detail: null, episodes: [] },
		]);
	});

	it('不是动画时保留已取回的详情并记录失败原因', async () => {
		const detail = { id: 3, name: '某书籍', type: 1 };
		getSubject.mockResolvedValue(detail);
		const requests: BangumiSubjectRequest[] = [];

		await expect(loadSubjects([3], (request) => requests.push(request))).rejects.toThrow('不是动画');
		expect(getSubjectEpisodes).not.toHaveBeenCalled();
		expect(requests).toEqual([
			{ subjectId: 3, ok: false, error: 'Bangumi 条目 3 不是动画（type=1）', detail, episodes: [] },
		]);
	});
});
