import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { Readable } from 'node:stream';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Episode } from '~server/data/episode';
import { Series } from '~server/data/series';
import { LibraryRoot } from '~server/data/library';
import { createSeason, createSeries, listLibraryEntries, listLibraryRoots } from '~server/src/library/create';
import { readIdMap } from '~server/src/library/id-map';
import { trashEpisodesDirOf } from '~server/src/library/paths';
import { writeUploadChunk } from '~server/src/upload/chunks';
import { finalizeVideoUpload } from '~server/src/upload/complete';
import { finalizeImageUploads } from '~server/src/upload/images';
import { replaceVideoSource } from '~server/src/upload/replace';
import {
	createUploadSession,
	dropUploadSession,
	requireUploadSession,
	resetUploadSessions,
} from '~server/src/upload/session';
import { libraryCreateSeasonSchema, libraryCreateSeriesSchema } from '~server/src/schema/library-create';

/**
 * 新建系列 / 季的编排。
 *
 * 真建目录、真扫描、真写库（库根是临时目录），不做任何 Mock——
 * 这条流程的价值就在「目录 → 扫描 → 资料」的顺序上，Mock 掉任何一步都测不到回滚。
 * 全程不出网：用例不给条目 id，也不申请图片。
 */

const roots: string[] = [];

/**
 * 本文件专用的应用数据目录。
 *
 * 目录白名单文件（`<prefix>.video.json`）默认落在服务目录，而 `cli-directories` 等用例
 * 也在读同一份——并行跑时互相把对方的临时根写进白名单，表现为「偶发 ENOENT / 排序校验失败」。
 * 用 `ANIME_VIDEO_DATA_DIR` 隔离后各写各的。
 *
 * 必须在**导入数据层之前**设好：`Common.__path` 是 getter 会跟着环境变量走，但 `Data`
 * 实例按路径缓存，早读到的旧路径不会被重新解析。
 */
const dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-video-create-data-'));
process.env.ANIME_VIDEO_DATA_DIR = dataDirectory;

async function makeRoot(name: string) {
	const root = path.join(os.tmpdir(), `anime-video-create-${process.pid}-${name}`);
	await fs.rm(root, { recursive: true, force: true });
	await fs.mkdir(root, { recursive: true });
	roots.push(root);
	return root;
}

/** 切换白名单并加载库：生产上「加载」发生在启动与 `dir` 命令里，扫描只读已加载实例 */
async function useRoot(root: string) {
	await Series.setDirectories(root);
	await LibraryRoot.loadAll([root]);
	await Series.clearCache();
}

const noopLog = () => {};

beforeEach(async () => {
	await LibraryRoot.reset();
});

afterEach(async () => {
	await LibraryRoot.reset();
	await Series.clearCache();
});

afterAll(async () => {
	// Windows 下并行移除多个刚写入的库目录会偶发 EPERM；逐个清理并重试短暂文件占用。
	for (const root of roots) {
		await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
	}
	// 目录白名单写在自己这份数据目录里（见上面的 `ANIME_VIDEO_DATA_DIR`），这里连同它一起清掉
	delete process.env.ANIME_VIDEO_DATA_DIR;
	await fs.rm(dataDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('新建系列', () => {
	it('连带首季一起建：目录、.img、扫描与资料都到位', async () => {
		const root = await makeRoot('series');
		await useRoot(root);

		const result = await createSeries(
			{
				rootIndex: 0,
				directoryName: ' 某动画 ',
				season: {
					directoryName: '第 1 季',
					subjectIds: [],
					profile: { title: '某动画', description: '简介', date: { year: 2026, month: 10 }, status: 2 },
				},
			},
			noopLog,
		);

		// 名称归一化后落到磁盘：调用方传的首尾空白不会变成目录名的一部分
		expect(result.series.title).toBe('某动画');
		expect(result.season.title).toBe('某动画');
		expect(result.season.description).toBe('简介');
		expect(result.season.date).toEqual([2026, 10]);
		// 首季一定是独立的：不独立就没有卡片，等于建了个空壳
		expect(result.season.asEntry).toBe(true);
		expect(await fs.stat(path.join(root, '某动画')).then((stats) => stats.isDirectory())).toBe(true);
		expect(await fs.stat(path.join(root, '某动画', '第 1 季')).then((stats) => stats.isDirectory())).toBe(true);
		expect(await fs.stat(path.join(root, '某动画', '.img')).then((stats) => stats.isDirectory())).toBe(true);
		// 季来自子目录扫描，系列根目录下的视频不算集
		expect(result.season.episodes).toEqual([]);
	});

	it('同名目录已存在时冲突，不覆盖已有内容', async () => {
		const root = await makeRoot('conflict');
		await useRoot(root);
		await fs.mkdir(path.join(root, '某动画'));
		await fs.writeFile(path.join(root, '某动画', 'note.txt'), 'mine');

		await expect(
			createSeries(
				{ rootIndex: 0, directoryName: '某动画', season: { directoryName: '第 1 季', subjectIds: [] } },
				noopLog,
			),
		).rejects.toMatchObject({ code: 409 });
		expect(await fs.readFile(path.join(root, '某动画', 'note.txt'), 'utf-8')).toBe('mine');
	});

	it('首季目录名非法时回滚系列目录，不留半个壳', async () => {
		const root = await makeRoot('rollback');
		await useRoot(root);

		await expect(
			createSeries(
				{ rootIndex: 0, directoryName: '某动画', season: { directoryName: '../逃逸', subjectIds: [] } },
				noopLog,
			),
		).rejects.toMatchObject({ code: 400 });
		// 系列目录是这次建出来的，必须删掉；只删空目录，所以 `.img` 也要能被删掉
		await expect(fs.stat(path.join(root, '某动画'))).rejects.toMatchObject({ code: 'ENOENT' });
	});

	it('根目录下标越界时直接拒绝', async () => {
		const root = await makeRoot('index');
		await useRoot(root);
		await expect(
			createSeries(
				{ rootIndex: 3, directoryName: '某动画', season: { directoryName: '第 1 季', subjectIds: [] } },
				noopLog,
			),
		).rejects.toMatchObject({ code: 400 });
	});

	it('系列主节点资料缺省时复制首季资料', async () => {
		const root = await makeRoot('copy');
		await useRoot(root);
		const result = await createSeries(
			{
				rootIndex: 0,
				directoryName: '某动画',
				season: { directoryName: '第 1 季', subjectIds: [], profile: { title: '某动画', status: 1 } },
			},
			noopLog,
		);
		expect(result.series.title).toBe('某动画');
		expect(result.series.status).toBe(1);
	});
});

describe('新建季', () => {
	it('建在所属系列下，空条目时默认不独立', async () => {
		const root = await makeRoot('season');
		await useRoot(root);
		const created = await createSeries(
			{ rootIndex: 0, directoryName: '某动画', season: { directoryName: '第 1 季', subjectIds: [] } },
			noopLog,
		);

		const result = await createSeason(
			created.series.id,
			{ directoryName: '第 2 季', subjectIds: [], profile: { title: '第二季' } },
			noopLog,
		);

		expect(result.season.title).toBe('第二季');
		// 没有绑定条目就不存在「独立卡片」：默认并入，避免出现一张点不进内容的卡
		expect(result.season.asEntry).toBe(false);
		expect(await fs.stat(path.join(root, '某动画', '第 2 季')).then((stats) => stats.isDirectory())).toBe(true);
		// 传回的系列里能看到新季
		expect(result.series.seasons.map((season) => season.title)).toContain('第二季');
	});

	it('重名时冲突，且不动系列里的其它内容', async () => {
		const root = await makeRoot('season-conflict');
		await useRoot(root);
		const created = await createSeries(
			{ rootIndex: 0, directoryName: '某动画', season: { directoryName: '第 1 季', subjectIds: [] } },
			noopLog,
		);
		await expect(
			createSeason(created.series.id, { directoryName: '第 1 季', subjectIds: [] }, noopLog),
		).rejects.toMatchObject({ code: 409 });
		expect(await fs.stat(path.join(root, '某动画', '第 1 季')).then((stats) => stats.isDirectory())).toBe(true);
	});
});

describe('参数模式', () => {
	it('首季必填：只给系列名等于建一个绑不了资料的壳', () => {
		expect(libraryCreateSeriesSchema.safeParse({ rootIndex: 0, directoryName: '某动画' }).success).toBe(false);
		expect(
			libraryCreateSeriesSchema.safeParse({
				rootIndex: 0,
				directoryName: '某动画',
				season: { directoryName: '第 1 季', subjectIds: [] },
			}).success,
		).toBe(true);
	});

	it('一个季最多三个条目，图集尺寸最多四档', () => {
		const season = (extra: Record<string, unknown>) => ({
			seriesId: 'x',
			directoryName: '第 1 季',
			subjectIds: [],
			...extra,
		});
		expect(libraryCreateSeasonSchema.safeParse(season({ subjectIds: [1, 2, 3] })).success).toBe(true);
		expect(libraryCreateSeasonSchema.safeParse(season({ subjectIds: [1, 2, 3, 4] })).success).toBe(false);
		expect(libraryCreateSeasonSchema.safeParse(season({ imageSizes: ['large'] })).success).toBe(true);
		// `grid` 与下载接口一致：只是列表缩略图，不入库
		expect(libraryCreateSeasonSchema.safeParse(season({ imageSizes: ['grid'] })).success).toBe(false);
	});

	it('根目录下标不能是负数', () => {
		expect(
			libraryCreateSeriesSchema.safeParse({
				rootIndex: -1,
				directoryName: '某动画',
				season: { directoryName: '第 1 季', subjectIds: [] },
			}).success,
		).toBe(false);
	});
});

describe('根目录选项', () => {
	it('下标与白名单顺序一致：抽屉提交的 rootIndex 必须指回同一个根', async () => {
		const first = await makeRoot('roots-a');
		const second = await makeRoot('roots-b');
		await useRoot(first);
		await Series.setDirectories(first, second);
		const options = listLibraryRoots(await Series.getDirectories());
		expect(options).toEqual([
			{ index: 0, path: first },
			{ index: 1, path: second },
		]);
	});

	it('空白名单给空数组，不补占位项', () => {
		expect(listLibraryRoots([])).toEqual([]);
	});
});

describe('根目录现状', () => {
	/**
	 * 抽屉靠这份数据做「选已有系列」与提交前判重。
	 *
	 * 两处容易漏：① 还没成系列的普通目录也会挡住同名新建，必须出现在 `directories` 里；
	 * ② 判重比的是**季目录名**而不是季标题，标题可以随便改。
	 */
	it('列出目录名与已有系列（含季目录名）', async () => {
		const root = await makeRoot('entries');
		await useRoot(root);
		// 空目录：扫描不出系列，但同名新建一样会 409
		await fs.mkdir(path.join(root, '空的目录'));
		const created = await createSeries(
			{
				rootIndex: 0,
				directoryName: '某动画',
				season: { directoryName: '第 1 季', subjectIds: [], profile: { title: '改过的标题' } },
			},
			noopLog,
		);

		const entries = await listLibraryEntries(0);
		expect(entries.directories).toEqual(expect.arrayContaining(['某动画', '空的目录']));
		// 内部目录不参与判重（本来就不可写）
		expect(entries.directories.some((name) => name.startsWith('.'))).toBe(false);

		const item = entries.series.find((series) => series.id === created.series.id);
		expect(item).toMatchObject({ name: '某动画', path: path.join(root, '某动画') });
		// 季给的是目录名，不是标题
		expect(item?.seasons).toEqual([{ id: created.season.id, name: '第 1 季', title: '改过的标题' }]);
	});

	it('下标越界时拒绝：不能拿任意目录当根去列', async () => {
		const root = await makeRoot('entries-index');
		await useRoot(root);
		await expect(listLibraryEntries(2)).rejects.toMatchObject({ code: 400 });
	});
});

describe('复用已有图片', () => {
	/** 在系列 `.img` 下放一张图；扩展名必须在白名单里 */
	async function seedImage(root: string, seriesName: string, name: string) {
		const dir = path.join(root, seriesName, '.img');
		await fs.mkdir(dir, { recursive: true });
		await fs.writeFile(path.join(dir, name), Buffer.from('fake-image'));
	}

	it('新建季时把 .img 里的已有图片按顺序写进季图集', async () => {
		const root = await makeRoot('reuse-image');
		await useRoot(root);
		const created = await createSeries(
			{ rootIndex: 0, directoryName: '某动画', season: { directoryName: '第 1 季', subjectIds: [] } },
			noopLog,
		);
		await seedImage(root, '某动画', 'cover.jpg');
		await seedImage(root, '某动画', 'bg.jpg');

		const result = await createSeason(
			created.series.id,
			{
				directoryName: '第 2 季',
				subjectIds: [],
				imageRefs: ['.img/bg.jpg', '.img/cover.jpg'],
			},
			noopLog,
		);

		expect(result.season.images.map((image) => image.split(/[\\/]/).pop())).toEqual(['bg.jpg', 'cover.jpg']);
	});

	it('引用不存在时 400，且不建季目录', async () => {
		const root = await makeRoot('reuse-image-missing');
		await useRoot(root);
		const created = await createSeries(
			{ rootIndex: 0, directoryName: '某动画', season: { directoryName: '第 1 季', subjectIds: [] } },
			noopLog,
		);

		await expect(
			createSeason(
				created.series.id,
				{ directoryName: '第 2 季', subjectIds: [], imageRefs: ['.img/missing.jpg'] },
				noopLog,
			),
		).rejects.toMatchObject({ code: 400 });
		await expect(fs.stat(path.join(root, '某动画', '第 2 季'))).rejects.toThrow();
	});

	it('绝对路径或文件名不算引用：整批 400 而不是静默丢弃', async () => {
		const root = await makeRoot('reuse-image-invalid');
		await useRoot(root);
		const created = await createSeries(
			{ rootIndex: 0, directoryName: '某动画', season: { directoryName: '第 1 季', subjectIds: [] } },
			noopLog,
		);
		await seedImage(root, '某动画', 'cover.jpg');

		await expect(
			createSeason(
				created.series.id,
				{ directoryName: '第 2 季', subjectIds: [], imageRefs: ['cover.jpg'] },
				noopLog,
			),
		).rejects.toMatchObject({ code: 400 });
	});
});

describe('上传会话落在季目录', () => {
	beforeEach(() => {
		resetUploadSessions();
	});

	it('临时文件出现在季目录且以点开头，不做 rename、不生成正式视频', async () => {
		const root = await makeRoot('upload-session');
		await useRoot(root);
		const created = await createSeries(
			{ rootIndex: 0, directoryName: '某动画', season: { directoryName: '第 1 季', subjectIds: [] } },
			noopLog,
		);
		const season = await Series.getSeasonById(created.season.id);

		const session = createUploadSession({
			kind: 'video',
			seriesId: created.series.id,
			seasonId: created.season.id,
			targetDir: season.getDirectory(),
			fileName: '第 01 集.mkv',
			size: 8,
			chunkSize: 8,
		});
		await writeUploadChunk(session.uploadId, 0, Readable.from([Buffer.alloc(8)]));

		const entries = await fs.readdir(season.getDirectory());
		// 点开头 → 扫描不登记；此刻也不该出现同名正式文件（落位在 P8②）
		expect(entries.some((name) => name === '第 01 集.mkv')).toBe(false);
		expect(entries.some((name) => name.startsWith('.upload-') && name.endsWith('.part'))).toBe(true);
		expect((await fs.stat(session.partPath)).size).toBe(8);
	});

	it('放弃上传后季目录回到原样', async () => {
		const root = await makeRoot('upload-drop');
		await useRoot(root);
		const created = await createSeries(
			{ rootIndex: 0, directoryName: '某动画', season: { directoryName: '第 1 季', subjectIds: [] } },
			noopLog,
		);
		const season = await Series.getSeasonById(created.season.id);

		const session = createUploadSession({
			kind: 'video',
			seriesId: created.series.id,
			seasonId: created.season.id,
			targetDir: season.getDirectory(),
			fileName: '第 01 集.mkv',
			size: 8,
			chunkSize: 8,
		});
		await writeUploadChunk(session.uploadId, 0, Readable.from([Buffer.alloc(8)]));
		await fs.rm(session.partPath, { force: true });
		dropUploadSession(session.uploadId);

		expect(await fs.readdir(season.getDirectory())).toEqual([]);
	});
});

describe('上传落位', () => {
	/** 真实 MP4 头：box 长度 24 + 'ftyp' + 'mp42'，后接 8 字节内容凑 24 */
	const MP4 = Buffer.from([
		0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00, 0x00, 0x01, 0x02,
		0x03, 0x04, 0x05, 0x06, 0x07, 0x08,
	]);

	async function makeSeasonWithUpload(fileName: string, content: Buffer, declaredSize = content.length) {
		const root = await makeRoot('upload-complete');
		await useRoot(root);
		const created = await createSeries(
			{ rootIndex: 0, directoryName: '某动画', season: { directoryName: '第 1 季', subjectIds: [] } },
			noopLog,
		);
		const season = await Series.getSeasonById(created.season.id);
		const session = createUploadSession({
			kind: 'video',
			seriesId: created.series.id,
			seasonId: created.season.id,
			targetDir: season.getDirectory(),
			fileName,
			size: declaredSize,
			chunkSize: 1024,
		});
		if (content.length) {
			await writeUploadChunk(session.uploadId, 0, Readable.from([content]));
		}
		return { created, season, session };
	}

	it('正常落位：文件进季目录并登记成集', async () => {
		const { created, season, session } = await makeSeasonWithUpload('第 01 集.mp4', MP4);
		const result = await finalizeVideoUpload(session);

		expect(result.container).toBe('mp4');
		expect(result.fileName).toBe('第 01 集.mp4');
		expect(result.episodeId).toBeTruthy();

		const entries = await fs.readdir(season.getDirectory());
		expect(entries).toContain('第 01 集.mp4');
		// 临时文件已经 rename 掉，不该留在磁盘上
		expect(entries.some((name) => name.endsWith('.part'))).toBe(false);

		const episodes = await Episode.getAllEpisodes(await Series.getSeasonById(created.season.id));
		expect(episodes.some((episode) => episode.getDirectory().endsWith('第 01 集.mp4'))).toBe(true);
	});

	it('容器不认时 400，并清掉临时文件与会话', async () => {
		const fake = Buffer.from('这其实是一个文本文件，不是视频'.repeat(4));
		const { session } = await makeSeasonWithUpload('第 02 集.mp4', fake);

		await expect(finalizeVideoUpload(session)).rejects.toMatchObject({ code: 400 });
		await expect(fs.stat(session.partPath)).rejects.toThrow();
		expect(() => requireUploadSession(session.uploadId)).toThrowError(expect.objectContaining({ code: 404 }));
	});

	it('同名文件已存在时 409，且不动原文件、保留 .part', async () => {
		const { season, session } = await makeSeasonWithUpload('第 01 集.mp4', MP4);
		const existing = path.join(season.getDirectory(), '第 01 集.mp4');
		await fs.writeFile(existing, 'already here');

		await expect(finalizeVideoUpload(session)).rejects.toMatchObject({ code: 409 });
		expect(await fs.readFile(existing, 'utf8')).toBe('already here');
		expect((await fs.stat(session.partPath)).size).toBe(MP4.length);
	});

	it('还没传完时 400，保留 .part 可续传', async () => {
		const { session } = await makeSeasonWithUpload('第 03 集.mp4', MP4, MP4.length + 100);
		await expect(finalizeVideoUpload(session)).rejects.toMatchObject({ code: 400 });
		expect((await fs.stat(session.partPath)).size).toBe(MP4.length);
	});

	it('扩展名不在白名单时 400，即使内容看起来像视频', async () => {
		const { session } = await makeSeasonWithUpload('第 04 集.txt', MP4);
		await expect(finalizeVideoUpload(session)).rejects.toMatchObject({ code: 400 });
		await expect(fs.stat(session.partPath)).rejects.toThrow();
	});
});

/**
 * 换源。
 *
 * 与「新增一集」的关键差别：文件名变了 → 集 id 必然变 → 旧 id 上的绑定要迁到新 id。
 * 因此每一条用例都同时看三处：磁盘（新文件在、旧文件进回收站）、库（行数与资料）、
 * `.data/idmap.json`（old→new）。只测「文件换了」是不够的。
 */
describe('换源', () => {
	// 与「上传落位」同一份最小 MP4 头：`ftyp` + 足够长度，容器识别只看前 16 字节
	const MP4 = Buffer.from([
		0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00, 0x00, 0x01, 0x02,
		0x03, 0x04, 0x05, 0x06, 0x07, 0x08,
	]);

	interface ReplaceFixture {
		root: string;
		seriesId: string;
		seasonId: string;
		seasonDirectory: string;
		episodeIds: string[];
	}

	/** 建一个系列 + 一季，并逐份上传出若干集（真扫描、真写库） */
	async function makeSeason(name: string, fileNames: string[]): Promise<ReplaceFixture> {
		const root = await makeRoot(name);
		await useRoot(root);
		const created = await createSeries(
			{ rootIndex: 0, directoryName: '某动画', season: { directoryName: '第 1 季', subjectIds: [] } },
			noopLog,
		);
		const season = await Series.getSeasonById(created.season.id);
		const episodeIds: string[] = [];
		for (const fileName of fileNames) {
			const result = await finalizeVideoUpload(
				await uploadSession(created.series.id, created.season.id, season.getDirectory(), fileName),
			);
			episodeIds.push(result.episodeId);
		}
		return {
			root,
			seriesId: created.series.id,
			seasonId: created.season.id,
			seasonDirectory: season.getDirectory(),
			episodeIds,
		};
	}

	/** 造一个已写完 `.part` 的会话；`overrides` 用来表达换源与非法内容 */
	async function uploadSession(
		seriesId: string,
		seasonId: string,
		directory: string,
		fileName: string,
		overrides: { replaceEpisodeId?: string; sourceId?: string; content?: Buffer; size?: number } = {},
	) {
		const content = overrides.content ?? MP4;
		const session = createUploadSession({
			kind: 'video',
			seriesId,
			seasonId,
			...(overrides.replaceEpisodeId ? { replaceEpisodeId: overrides.replaceEpisodeId } : {}),
			...(overrides.sourceId ? { sourceId: overrides.sourceId } : {}),
			targetDir: directory,
			fileName,
			size: overrides.size ?? content.length,
			chunkSize: 1024,
		});
		if (content.length) {
			await writeUploadChunk(session.uploadId, 0, Readable.from([content]));
		}
		return session;
	}

	it('落位新文件、旧文件进回收站、旧行的标题与排序搬过去、id 映射写进 idmap', async () => {
		const fixture = await makeSeason('replace-basic', ['第 01 集.mp4', '第 02 集.mp4']);
		const [oldEpisodeId] = fixture.episodeIds;
		const oldEpisode = await Series.getEpisodeById(oldEpisodeId!);
		await oldEpisode.updateTitle('自定义标题');
		await oldEpisode.updateKind('special');
		await oldEpisode.waitDataSave();

		const session = await uploadSession(
			fixture.seriesId,
			fixture.seasonId,
			fixture.seasonDirectory,
			'第 01 集 重制.mp4',
			{ replaceEpisodeId: oldEpisodeId },
		);
		const result = await replaceVideoSource(session, noopLog);

		// 新集是新 id，与旧 id 不同；响应带回旧 id 供前端迁移
		expect(result.episodeId).not.toBe(oldEpisodeId);
		expect(result.replace?.oldEpisodeId).toBe(oldEpisodeId);
		expect(result.fileName).toBe('第 01 集 重制.mp4');
		expect(result.replace?.trashed).toBe(true);

		// 磁盘：新文件在季目录，旧文件进回收目录（不删除）
		const entries = await fs.readdir(fixture.seasonDirectory);
		expect(entries).toContain('第 01 集 重制.mp4');
		expect(entries).not.toContain('第 01 集.mp4');
		const trash = await fs.readdir(trashEpisodesDirOf(fixture.root));
		expect(trash.some((name) => name.endsWith('-第 01 集.mp4'))).toBe(true);

		// 库：仍然是两集，顺序与资料跟着旧行走
		const season = await Series.getSeasonById(fixture.seasonId);
		const episodes = await Episode.getAllEpisodes(season);
		expect(episodes.map((episode) => episode.getEpisodeName())).toEqual(['第 01 集 重制.mp4', '第 02 集.mp4']);
		const replaced = episodes[0]!;
		expect(await replaced.title).toBe('自定义标题');
		expect(await replaced.kind).toBe('special');
		expect(await replaced.sort).toBe(1);
		expect(await replaced.sourceId).toBe('upload');

		// idmap：只追加这一对的增量，generatedAt 可用于前端判断「是否需要应用」
		const map = await readIdMap([fixture.root]);
		expect(map?.episodes).toEqual({ [oldEpisodeId!]: result.episodeId });
		expect(result.replace?.idMapPatch.episodes).toEqual({ [oldEpisodeId!]: result.episodeId });
		expect(result.replace?.idMapPatch.generatedAt).toBe(map?.generatedAt);
	});

	it('新文件名与季内其它集重名时加后缀，不覆盖任何已有文件', async () => {
		const fixture = await makeSeason('replace-suffix', ['第 01 集.mp4', '第 02 集.mp4']);
		const [oldEpisodeId] = fixture.episodeIds;

		const session = await uploadSession(
			fixture.seriesId,
			fixture.seasonId,
			fixture.seasonDirectory,
			'第 02 集.mp4',
			{ replaceEpisodeId: oldEpisodeId },
		);
		const result = await replaceVideoSource(session, noopLog);

		expect(result.fileName).toBe('第 02 集-2.mp4');
		// 另一集的文件保持原样：覆盖别的集比换源失败糟得多
		expect(await fs.readFile(path.join(fixture.seasonDirectory, '第 02 集.mp4'))).toEqual(MP4);
		expect(await fs.readFile(path.join(fixture.seasonDirectory, '第 02 集-2.mp4'))).toEqual(MP4);
	});

	it('同一集的第二个换源会话 409，不会两个任务互相 rename', async () => {
		const fixture = await makeSeason('replace-busy', ['第 01 集.mp4']);
		const [oldEpisodeId] = fixture.episodeIds;
		await uploadSession(fixture.seriesId, fixture.seasonId, fixture.seasonDirectory, '第 01 集 A.mp4', {
			replaceEpisodeId: oldEpisodeId,
		});
		await expect(
			uploadSession(fixture.seriesId, fixture.seasonId, fixture.seasonDirectory, '第 01 集 B.mp4', {
				replaceEpisodeId: oldEpisodeId,
			}),
		).rejects.toMatchObject({ code: 409 });
	});

	it('容器不认时 400：旧文件、旧行与 idmap 全部保持原样', async () => {
		const fixture = await makeSeason('replace-invalid', ['第 01 集.mp4']);
		const [oldEpisodeId] = fixture.episodeIds;
		const session = await uploadSession(
			fixture.seriesId,
			fixture.seasonId,
			fixture.seasonDirectory,
			'第 01 集 坏文件.mp4',
			{
				replaceEpisodeId: oldEpisodeId,
				content: Buffer.from('这不是视频，只是一段文本'.repeat(4)),
			},
		);

		await expect(replaceVideoSource(session, noopLog)).rejects.toMatchObject({ code: 400 });
		expect(await fs.readFile(path.join(fixture.seasonDirectory, '第 01 集.mp4'))).toEqual(MP4);
		await expect(fs.stat(session.partPath)).rejects.toThrow();
		expect(await readIdMap([fixture.root])).toBeNull();
	});

	it('换源会话的 .part 以集 id 命名，扫描不会把它当成集', async () => {
		const fixture = await makeSeason('replace-part-name', ['第 01 集.mp4']);
		const [oldEpisodeId] = fixture.episodeIds;
		const session = await uploadSession(
			fixture.seriesId,
			fixture.seasonId,
			fixture.seasonDirectory,
			'第 01 集 重制.mp4',
			{ replaceEpisodeId: oldEpisodeId },
		);

		expect(path.basename(session.partPath)).toBe(`.replace-${oldEpisodeId}.part`);
		expect(await fs.readdir(fixture.seasonDirectory)).toContain(`.replace-${oldEpisodeId}.part`);
	});
});

describe('图片上传入库', () => {
	/** 1×1 透明 PNG：magic bytes 与 IHDR 都合法，image-size 能读出 1×1 */
	const PNG = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==',
		'base64',
	);

	/** 返回 Series 实例（DTO 没有 getDirectory，取绝对路径要用实例） */
	async function makeSeriesForImage() {
		const root = await makeRoot('upload-image');
		await useRoot(root);
		const created = await createSeries(
			{ rootIndex: 0, directoryName: '某动画', season: { directoryName: '第 1 季', subjectIds: [] } },
			noopLog,
		);
		return await Series.getSeriesById(created.series.id);
	}

	async function uploadImage(seriesId: string, fileName: string, content: Buffer) {
		const series = await Series.getSeriesById(seriesId);
		const session = createUploadSession({
			kind: 'image',
			seriesId,
			targetDir: path.join(series.getDirectory(), '.img'),
			fileName,
			size: content.length,
			chunkSize: 1024,
		});
		await writeUploadChunk(session.uploadId, 0, Readable.from([content]));
		return session;
	}

	it('落位成 .img/<hash>.png 并写进系列图集', async () => {
		const series = await makeSeriesForImage();
		const session = await uploadImage(await series.id, '封面.png', PNG);

		const result = await finalizeImageUploads(await series.id, [session.uploadId]);
		expect(result.failed).toEqual([]);
		expect(result.created).toHaveLength(1);
		const reference = result.created[0]!;
		expect(reference).toMatch(/^\.img\/[0-9a-f]{16}\.png$/);

		const refreshed = await Series.getSeriesById(await series.id);
		// DTO 的 images 是**绝对路径**（store 里存 `.img/x.png` 引用，读取时拼上系列目录）
		expect((await refreshed.getValue()).images).toContain(path.join(series.getDirectory(), reference));
		// 临时文件已 rename，磁盘上只剩正式文件
		const files = await fs.readdir(path.join(series.getDirectory(), '.img'));
		expect(files.some((name) => name.endsWith('.part'))).toBe(false);
		expect(files).toContain(path.basename(reference));
	});

	it('同一张图重复上传幂等：引用相同、不报 409', async () => {
		const series = await makeSeriesForImage();
		const first = await uploadImage(await series.id, '封面.png', PNG);
		const second = await uploadImage(await series.id, '副本.png', PNG);

		const a = await finalizeImageUploads(await series.id, [first.uploadId]);
		const b = await finalizeImageUploads(await series.id, [second.uploadId]);
		expect(a.created[0]).toBe(b.created[0]);

		const files = await fs.readdir(path.join(series.getDirectory(), '.img'));
		expect(files.filter((name) => /^[0-9a-f]{16}\.png$/.test(name))).toHaveLength(1);
	});

	it('内容不是图片时记 failed 并清掉临时文件', async () => {
		const series = await makeSeriesForImage();
		const fake = await uploadImage(await series.id, '假的.jpg', Buffer.from('这其实是一段文本'.repeat(10)));

		const result = await finalizeImageUploads(await series.id, [fake.uploadId]);
		expect(result.created).toEqual([]);
		expect(result.failed[0]?.message).toContain('图片');
		await expect(fs.stat(fake.partPath)).rejects.toThrow();
	});

	it('跨系列的会话被拒绝，不影响同批其它图片', async () => {
		// 同一个根下建两个系列：切白名单会让前一个系列查不到，跨系列场景必须同根
		const root = await makeRoot('upload-image-foreign');
		await useRoot(root);
		const first = await createSeries(
			{ rootIndex: 0, directoryName: '动画 A', season: { directoryName: '第 1 季', subjectIds: [] } },
			noopLog,
		);
		const second = await createSeries(
			{ rootIndex: 0, directoryName: '动画 B', season: { directoryName: '第 1 季', subjectIds: [] } },
			noopLog,
		);

		// 会话属于 B，请求却指向 A
		const foreign = await uploadImage(second.series.id, '别的.png', PNG);
		const mine = await uploadImage(first.series.id, '我的.png', PNG);

		const result = await finalizeImageUploads(first.series.id, [foreign.uploadId, mine.uploadId]);
		expect(result.created).toHaveLength(1);
		expect(result.failed[0]?.message).toContain('不属于这个系列');
	});

	it('还没传完时记 failed 并保留会话', async () => {
		const series = await makeSeriesForImage();
		const uploaded = await uploadImage(await series.id, '半张.png', PNG);
		// 声明比实际大：模拟传了一半
		const session = createUploadSession({
			kind: 'image',
			seriesId: await series.id,
			targetDir: path.dirname(uploaded.partPath),
			fileName: '半张.png',
			size: PNG.length + 100,
			chunkSize: 1024,
		});
		await writeUploadChunk(session.uploadId, 0, Readable.from([PNG]));

		const result = await finalizeImageUploads(await series.id, [session.uploadId]);
		expect(result.created).toEqual([]);
		expect(result.failed[0]?.message).toContain('还没传完');
		expect((await fs.stat(session.partPath)).size).toBe(PNG.length);
	});

	it('落位前复核 .img：会话指向白名单外的目录时记 failed，不写文件', async () => {
		const series = await makeSeriesForImage();
		const outside = await makeRoot('upload-image-outside');
		const session = createUploadSession({
			kind: 'image',
			seriesId: await series.id,
			targetDir: outside,
			fileName: '越界.png',
			size: PNG.length,
			chunkSize: 1024,
		});
		await writeUploadChunk(session.uploadId, 0, Readable.from([PNG]));

		const result = await finalizeImageUploads(await series.id, [session.uploadId]);
		expect(result.created).toEqual([]);
		expect(result.failed[0]?.message).toContain('不在允许访问的范围内');
		// 只留下 `.part`，目标目录里没有新的图片文件
		expect(await fs.readdir(outside)).toEqual([path.basename(session.partPath)]);
	});
});

/**
 * 上传的路径边界。
 *
 * 会话里的 `targetDir` 正常情况下由控制器反查后给出，但会话能存活 30 分钟，
 * 期间目录可能被换成指向根外的链接；这里直接造「越界会话」验证落位前那道复核，
 * 确保「写不进去」而不是「写进去了才发现」。
 */
describe('上传路径边界', () => {
	const MP4 = Buffer.from([
		0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00, 0x00, 0x01, 0x02,
		0x03, 0x04, 0x05, 0x06, 0x07, 0x08,
	]);

	it('落位前复核目标目录：白名单外 403，`.part` 原样保留', async () => {
		// 白名单是 A 根，会话却指向 B 根（未配置）
		await useRoot(await makeRoot('bounds-allowed'));
		const outside = await makeRoot('bounds-outside');
		const session = createUploadSession({
			kind: 'video',
			seriesId: 'series-test',
			seasonId: 'season-test',
			targetDir: outside,
			fileName: '第 01 集.mp4',
			size: MP4.length,
			chunkSize: 1024,
		});
		await writeUploadChunk(session.uploadId, 0, Readable.from([MP4]));

		await expect(finalizeVideoUpload(session)).rejects.toMatchObject({ code: 403 });
		expect((await fs.stat(session.partPath)).size).toBe(MP4.length);
		expect(await fs.readdir(outside)).toEqual([path.basename(session.partPath)]);
	});

	it('临时文件被换成目录：写分片与落位都按 400 拒绝，不会把别的东西搬进季目录', async () => {
		const root = await makeRoot('bounds-part');
		await useRoot(root);
		const created = await createSeries(
			{ rootIndex: 0, directoryName: '某动画', season: { directoryName: '第 1 季', subjectIds: [] } },
			noopLog,
		);
		const season = await Series.getSeasonById(created.season.id);
		const session = createUploadSession({
			kind: 'video',
			seriesId: created.series.id,
			seasonId: created.season.id,
			targetDir: season.getDirectory(),
			fileName: '第 01 集.mp4',
			size: MP4.length,
			chunkSize: 1024,
		});
		// 用目录占住 `.part` 的路径：lstat 不是普通文件，必须拒绝（等价于符号链接被换掉）
		await fs.mkdir(session.partPath);

		await expect(writeUploadChunk(session.uploadId, 0, Readable.from([MP4]))).rejects.toMatchObject({ code: 400 });
		await expect(finalizeVideoUpload(session)).rejects.toMatchObject({ code: 400 });
		// 季目录里只有那个占位目录，没有正式文件
		expect(await fs.readdir(season.getDirectory())).toEqual([path.basename(session.partPath)]);
	});
});
