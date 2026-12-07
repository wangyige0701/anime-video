import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Status } from '~shared/http-status';
import { clearSettingsCache, updateSettings } from '~server/src/settings/store';

const mocks = vi.hoisted(() => ({ requestJsonWithRetry: vi.fn() }));

vi.mock('~server/src/integrations/http', () => ({
	requestJsonWithRetry: mocks.requestJsonWithRetry,
}));

const { searchSubjectPage, searchSubjects } = await import('~server/src/integrations/bangumi/client');
const { clearSearchCache, searchCacheSize } = await import('~server/src/integrations/bangumi/search-cache');

function page(total: number) {
	return {
		status: 200,
		headers: {},
		raw: '',
		data: {
			data: Array.from({ length: total }, (_, index) => ({
				id: index + 1,
				name: `subject-${index + 1}`,
				name_cn: '',
				date: '2020-01-01',
				eps: 12,
			})),
			total,
		},
	};
}

let directory: string;

describe('searchSubjects', () => {
	beforeEach(async () => {
		// 独立设置目录：开发机真实的 Bangumi 地址与 UA 不能渗进断言
		directory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-bangumi-client-'));
		process.env.ANIME_VIDEO_DATA_DIR = directory;
		clearSettingsCache();
		await updateSettings({ bangumi: { baseUrl: 'https://bangumi.test', userAgent: 'anime-video-test/1.0' } });
		clearSearchCache();
		mocks.requestJsonWithRetry.mockReset();
	});

	afterEach(async () => {
		clearSearchCache();
		clearSettingsCache();
		delete process.env.ANIME_VIDEO_DATA_DIR;
		await fs.rm(directory, { recursive: true, force: true });
	});

	it('上游非 200 抛 502，而不是当成「没有结果」', async () => {
		// 静默返回空页会让限流看起来和「这个名字搜不到」一模一样，候选少一批也没人知道
		mocks.requestJsonWithRetry.mockResolvedValue({ status: 503, headers: {}, raw: '', data: undefined });

		await expect(searchSubjects('关键词')).rejects.toMatchObject({
			code: Status.BadGateway,
			message: expect.stringContaining('HTTP 503'),
		});
		// 失败不进缓存，恢复后能立刻重试
		expect(searchCacheSize()).toBe(0);
	});

	it('200 但 body 无法解析时同样报错，不缓存空页', async () => {
		mocks.requestJsonWithRetry.mockResolvedValue({ status: 200, headers: {}, raw: '<html>', data: undefined });

		await expect(searchSubjects('关键词')).rejects.toMatchObject({
			code: Status.BadGateway,
			message: expect.stringContaining('无法解析'),
		});
		expect(searchCacheSize()).toBe(0);
	});

	it('成功页正常返回，并让第二次查询直接命中缓存', async () => {
		mocks.requestJsonWithRetry.mockResolvedValue(page(2));

		const first = await searchSubjects('关键词');
		expect(first.total).toBe(2);
		expect(first.data).toHaveLength(2);

		const second = await searchSubjects('关键词');
		expect(second).toEqual(first);
		// 同一关键词同一页只请求一次
		expect(mocks.requestJsonWithRetry).toHaveBeenCalledTimes(1);
	});
});

describe('searchSubjectPage', () => {
	beforeEach(() => {
		clearSearchCache();
		mocks.requestJsonWithRetry.mockReset();
		mocks.requestJsonWithRetry.mockResolvedValue(page(1));
	});

	it('只有日期区间时不传 keyword，改用 air_date 区间与 sort', async () => {
		await searchSubjectPage({ airDate: { from: '2026-10-01', to: '2027-01-01' }, sort: 'heat' });
		const body = mocks.requestJsonWithRetry.mock.calls[0]![1].body;
		// 空关键词不能传：上游会当成「搜空串」，返回全站随机结果
		expect(body).not.toHaveProperty('keyword');
		expect(body.filter).toEqual({
			type: [2],
			// 区间是字符串数组：上游按 `[]string` 解析，对象写法会 400
			air_date: ['>=2026-10-01', '<2027-01-01'],
		});
		expect(body.sort).toBe('heat');
	});

	it('关键词会 trim，空串按未填写处理', async () => {
		await searchSubjectPage({ keyword: '  某动画  ' });
		expect(mocks.requestJsonWithRetry.mock.calls[0]![1].body).toMatchObject({ keyword: '某动画' });

		mocks.requestJsonWithRetry.mockClear();
		await searchSubjectPage({ keyword: '   ', airDate: { from: '2026-10-01', to: '2027-01-01' } });
		expect(mocks.requestJsonWithRetry.mock.calls[0]![1].body).not.toHaveProperty('keyword');
	});

	it('缓存键带查询条件：关键词与季度不会互相命中', async () => {
		await searchSubjectPage({ keyword: '某动画' });
		await searchSubjectPage({ airDate: { from: '2026-10-01', to: '2027-01-01' }, sort: 'heat' });
		expect(mocks.requestJsonWithRetry).toHaveBeenCalledTimes(2);
		// 再各查一次都命中缓存
		await searchSubjectPage({ keyword: '某动画' });
		await searchSubjectPage({ airDate: { from: '2026-10-01', to: '2027-01-01' }, sort: 'heat' });
		expect(mocks.requestJsonWithRetry).toHaveBeenCalledTimes(2);
	});
});
