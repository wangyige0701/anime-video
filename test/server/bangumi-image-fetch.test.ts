import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Series } from '~server/data/series';

/**
 * 图片下载流程。
 *
 * 上游全部注入假实现：`ANIME_VIDEO_TEST_NO_NETWORK=1` 下真实请求会被拦下，
 * 而这批用例要验证的正是「怎么判断一张图能不能入库」，与网络无关。
 */

const requestBinary = vi.fn();
const getSubject = vi.fn();

vi.mock('~server/src/integrations/http', () => ({ requestBinary }));
vi.mock('~server/src/integrations/bangumi/client', () => ({ getSubject }));
vi.mock('~server/src/integrations/bangumi/config', () => ({
	resolveBangumiConfig: () => ({ baseUrl: 'https://api.bgm.tv', userAgent: 'test-agent', timeout: 5000, proxy: '' }),
}));
vi.mock('~server/src/settings/store', () => ({ readSettings: async () => ({}) }));

const { downloadSubjectImages } = await import('~server/src/integrations/bangumi/images');

/** 1×1 的合法 PNG */
const PNG_1X1 = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
	'base64',
);

function fakeSeries(existing: Record<string, Buffer> = {}) {
	const files = new Map(Object.entries(existing));
	const written: string[] = [];
	const series = {
		getImageLibrary: async () => [...files.keys()].map((name) => ({ name, size: 1, usedBySeries: false })),
		readImageFile: async (reference: string) => files.get(reference) ?? null,
		writeImageFile: async (name: string, data: Buffer) => {
			const reference = `.img/${name}`;
			files.set(reference, data);
			written.push(reference);
			return reference;
		},
	};
	return { series: series as unknown as Series, written };
}

function subject(images: Record<string, string>) {
	return { id: 1, name: '某动画', name_cn: '某动画', type: 2, images };
}

describe('批量下载 Bangumi 封面', () => {
	beforeEach(() => {
		requestBinary.mockReset();
		getSubject.mockReset();
	});

	it('下载成功后按固定文件名入库', async () => {
		getSubject.mockResolvedValue(subject({ large: 'https://lain.bgm.tv/pic/cover/l/ab/123.jpg' }));
		requestBinary.mockResolvedValue({
			status: 200,
			headers: { 'content-type': 'image/png' },
			body: PNG_1X1,
		});
		const { series, written } = fakeSeries();

		const result = await downloadSubjectImages(series, [1], ['large']);

		expect(result.created).toEqual(['.img/bgm-1-large.png']);
		expect(result.failed).toEqual([]);
		expect(written).toEqual(['.img/bgm-1-large.png']);
		// 文件名与扩展名由服务端决定，请求只带 UA 与体积上限
		expect(requestBinary).toHaveBeenCalledWith(
			'https://lain.bgm.tv/pic/cover/l/ab/123.jpg',
			expect.objectContaining({ headers: { 'User-Agent': 'test-agent' } }),
		);
	});

	it('已入库且校验通过时跳过，不再请求', async () => {
		getSubject.mockResolvedValue(subject({ large: 'https://lain.bgm.tv/pic/cover/l/ab/123.jpg' }));
		const { series } = fakeSeries({ '.img/bgm-1-large.png': PNG_1X1 });

		const result = await downloadSubjectImages(series, [1], ['large']);

		expect(result.skipped).toEqual(['.img/bgm-1-large.png']);
		expect(result.created).toEqual([]);
		expect(requestBinary).not.toHaveBeenCalled();
	});

	it('旧文件损坏时重新下载', async () => {
		getSubject.mockResolvedValue(subject({ large: 'https://lain.bgm.tv/pic/cover/l/ab/123.jpg' }));
		requestBinary.mockResolvedValue({ status: 200, headers: { 'content-type': 'image/png' }, body: PNG_1X1 });
		const { series, written } = fakeSeries({ '.img/bgm-1-large.png': Buffer.from('broken') });

		const result = await downloadSubjectImages(series, [1], ['large']);

		expect(written).toEqual(['.img/bgm-1-large.png']);
		expect(result.created).toEqual(['.img/bgm-1-large.png']);
	});

	it('重定向到非白名单域名时失败，不落盘', async () => {
		getSubject.mockResolvedValue(subject({ large: 'https://lain.bgm.tv/pic/cover/l/ab/123.jpg' }));
		requestBinary.mockResolvedValue({
			status: 302,
			headers: { location: 'https://evil.example.com/x.png' },
			body: Buffer.alloc(0),
		});
		const { series, written } = fakeSeries();

		const result = await downloadSubjectImages(series, [1], ['large']);

		expect(result.failed).toHaveLength(1);
		expect(result.failed[0]!.message).toContain('不在 Bangumi 域名内');
		expect(written).toEqual([]);
	});

	it('声明类型与实际内容不一致时失败', async () => {
		getSubject.mockResolvedValue(subject({ large: 'https://lain.bgm.tv/pic/cover/l/ab/123.jpg' }));
		requestBinary.mockResolvedValue({ status: 200, headers: { 'content-type': 'image/jpeg' }, body: PNG_1X1 });
		const { series, written } = fakeSeries();

		const result = await downloadSubjectImages(series, [1], ['large']);

		expect(result.failed[0]!.message).toContain('类型不一致');
		expect(written).toEqual([]);
	});

	it('单张失败不影响同一批的其它尺寸', async () => {
		getSubject.mockResolvedValue(
			subject({
				large: 'https://lain.bgm.tv/pic/cover/l/ab/123.jpg',
				common: 'https://lain.bgm.tv/pic/cover/c/ab/123.jpg',
			}),
		);
		requestBinary.mockResolvedValueOnce({ status: 500, headers: {}, body: Buffer.alloc(0) });
		requestBinary.mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'image/png' }, body: PNG_1X1 });
		const { series } = fakeSeries();

		const result = await downloadSubjectImages(series, [1], ['large', 'common']);

		expect(result.failed).toHaveLength(1);
		expect(result.failed[0]!.size).toBe('large');
		expect(result.created).toEqual(['.img/bgm-1-common.png']);
	});

	it('条目不存在时该条目的每个尺寸都记为失败', async () => {
		getSubject.mockResolvedValue(null);
		const { series } = fakeSeries();

		const result = await downloadSubjectImages(series, [9], ['large', 'small']);

		expect(result.failed.map((item) => item.size)).toEqual(['large', 'small']);
		expect(result.failed[0]!.message).toContain('不存在');
	});
});
