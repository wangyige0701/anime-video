import { describe, expect, it } from 'vitest';
import { getSeriesImageName, imageRefToPath } from '@/utils/series';

/**
 * 图集引用的转换。
 *
 * 服务端只收 `.img/<文件名>` 形式的引用（`isImageReference()` 要求正斜杠前缀），
 * 而前端图集里存的是绝对路径；Windows 上 `path.join` 出来的是反斜杠，
 * 直接透传会被服务端整条丢弃——请求 200、顺序却没写进去，是最难查的一类「回弹」。
 */

const DIRECTORY = 'D:\\anime\\某系列';

describe('绝对路径 → 图集引用', () => {
	it('Windows 反斜杠统一成正斜杠，并保留 .img/ 前缀', () => {
		expect(getSeriesImageName(DIRECTORY, `${DIRECTORY}\\.img\\cover.jpg`)).toBe('.img/cover.jpg');
	});

	it('已经是正斜杠的路径原样保留', () => {
		expect(getSeriesImageName(DIRECTORY, `${DIRECTORY}/.img/bgm-1-large.png`)).toBe('.img/bgm-1-large.png');
	});

	it('目录末尾带分隔符也能剥干净', () => {
		expect(getSeriesImageName(`${DIRECTORY}\\`, `${DIRECTORY}\\.img\\a.webp`)).toBe('.img/a.webp');
	});

	it('不在系列目录下的图片退化成文件名（只作为兜底，不参与校验）', () => {
		expect(getSeriesImageName(DIRECTORY, 'E:\\other\\b.gif')).toBe('b.gif');
	});

	it('转换结果满足服务端的引用格式：以 .img/ 开头且不含反斜杠', () => {
		const reference = getSeriesImageName(DIRECTORY, `${DIRECTORY}\\.img\\upload-abc.jpg`);
		expect(reference.startsWith('.img/')).toBe(true);
		expect(reference.includes('\\')).toBe(false);
	});
});

describe('图集引用 → 绝对路径', () => {
	it('按目录拼接，分隔符与 series.images 一致', () => {
		expect(imageRefToPath(DIRECTORY, '.img/upload-abc.jpg')).toBe(`${DIRECTORY}\\.img\\upload-abc.jpg`);
	});

	it('与 getSeriesImageName 互为往返', () => {
		const reference = '.img/upload-9f2.png';
		expect(getSeriesImageName(DIRECTORY, imageRefToPath(DIRECTORY, reference))).toBe(reference);
	});
});
