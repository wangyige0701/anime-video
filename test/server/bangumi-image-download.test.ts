import { describe, expect, it, vi } from 'vitest';
import {
	isAllowedImageUrl,
	inspectImage,
	normalizeDownloadInput,
	sniffImageType,
} from '~server/src/integrations/bangumi/images';

/**
 * 图片下载的校验部分。
 *
 * 这里只测「不联网就能判定」的规则：域名白名单、magic bytes、像素上限、入参归一化。
 * 真正的下载流程要注入假上游（见 `bangumi-image-fetch.test.ts`），不能出网。
 */

/** 1×1 的合法 PNG */
const PNG_1X1 = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
	'base64',
);

/** 只带 IHDR 的 PNG 头：用来构造「像素超大」的样本，避免造一张真的大图 */
function pngHeader(width: number, height: number) {
	const head = Buffer.alloc(33);
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
	head.writeUInt32BE(13, 8);
	head.write('IHDR', 12, 'latin1');
	head.writeUInt32BE(width, 16);
	head.writeUInt32BE(height, 20);
	head[24] = 8;
	head[25] = 6;
	return head;
}

describe('图片域名白名单', () => {
	it('只接受 bgm.tv 及其子域的 https 地址', () => {
		expect(isAllowedImageUrl('https://lain.bgm.tv/pic/cover/l/ab/cd/123.jpg')).toBe(true);
		expect(isAllowedImageUrl('https://bgm.tv/x.jpg')).toBe(true);
		expect(isAllowedImageUrl('https://api.bgm.tv/x.jpg')).toBe(true);
	});

	it('拒绝其它域名、http 与畸形地址', () => {
		expect(isAllowedImageUrl('https://evil.example.com/x.jpg')).toBe(false);
		// 后缀伪装：`bgm.tv.evil.com` 不是子域
		expect(isAllowedImageUrl('https://bgm.tv.evil.com/x.jpg')).toBe(false);
		expect(isAllowedImageUrl('http://lain.bgm.tv/x.jpg')).toBe(false);
		expect(isAllowedImageUrl('not a url')).toBe(false);
	});
});

describe('图片类型嗅探', () => {
	it('识别 png', async () => {
		expect(await sniffImageType(PNG_1X1)).toBe('png');
	});

	it('识别 jpeg / webp / gif', async () => {
		expect(await sniffImageType(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)]))).toBe(
			'jpg',
		);
		const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(8)]);
		expect(await sniffImageType(webp)).toBe('webp');
		expect(await sniffImageType(Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(10)]))).toBe('gif');
	});

	it('HTML 错误页与过短内容都判为不可识别', async () => {
		expect(await sniffImageType(Buffer.from('<!DOCTYPE html><html></html>'))).toBe(null);
		expect(await sniffImageType(Buffer.from([0xff, 0xd8]))).toBe(null);
	});
});

describe('图片校验', () => {
	it('合法 png 返回扩展名与尺寸', async () => {
		await expect(inspectImage(PNG_1X1, 'image/png')).resolves.toEqual({ extension: '.png', width: 1, height: 1 });
	});

	it('Content-Type 与实际内容不一致时拒绝', async () => {
		// 上游把错误页标成图片的情况真实存在，扩展名写错只会让前端静默裂图
		await expect(inspectImage(PNG_1X1, 'image/jpeg')).rejects.toThrowError(/类型不一致/);
	});

	it('像素超过上限时拒绝', async () => {
		const huge = pngHeader(9000, 9000);
		await expect(inspectImage(huge, 'image/png')).rejects.toThrowError(/像素过多/);
	});

	it('尺寸无法解析时拒绝', async () => {
		await expect(
			inspectImage(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)]), 'image/jpeg'),
		).rejects.toThrowError(/无法解析图片尺寸/);
	});
});

describe('下载入参归一化', () => {
	it('条目去重，尺寸去重并丢弃未知项', () => {
		expect(normalizeDownloadInput([1, 1, 2], ['large', 'grid', 'large'])).toEqual({
			subjectIds: [1, 2],
			sizes: ['large'],
		});
	});

	it('没有有效尺寸时拒绝', () => {
		// 提示文案在 `body` 上（与编排层其它 ApiError 一致），由响应中间件转给前端
		expect(() => normalizeDownloadInput([1], ['grid'])).toThrowError(
			expect.objectContaining({ body: expect.stringContaining('至少一个图片尺寸') }),
		);
	});

	it('条目数量必须在 1 到 10 之间', () => {
		const tooFew = () => normalizeDownloadInput([], ['large']);
		const tooMany = () =>
			normalizeDownloadInput(
				Array.from({ length: 11 }, (_, i) => i + 1),
				['large'],
			);
		expect(tooFew).toThrowError(expect.objectContaining({ body: expect.stringContaining('1 到 10') }));
		expect(tooMany).toThrowError(expect.objectContaining({ body: expect.stringContaining('1 到 10') }));
	});
});
