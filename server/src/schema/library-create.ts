import { z } from 'zod';
import { isWritableSeriesStatus } from '~shared/series-status';
import { seriesTypes } from '~shared/series-types';

const minSeriesType = seriesTypes[0]!.id;
const maxSeriesType = seriesTypes[seriesTypes.length - 1]!.id;

/**
 * 新建系列 / 新建季的入参。
 *
 * 目录名这里只保证「非空、长度合理」：真正的名称策略在 `normalizeEntryName()`
 * （NFKC、非法字符、保留名、结尾点空格、长度上限），它抛的错带具体原因，比 schema 里的
 * 通用文案更有用。两处都做是为了挡住明显异常的输入，而不是把规则抄两遍。
 */
const directoryNameField = z.string().trim().min(1, '目录名不能为空').max(200);

const profileField = z
	.object({
		title: z.string().trim().max(200).optional(),
		description: z.string().trim().max(5000).optional(),
		date: z
			.union([
				z.object({
					year: z.number().int().min(1900).max(9999),
					month: z.number().int().min(1).max(12),
				}),
				z.null(),
			])
			.optional(),
		types: z.array(z.number().int().min(minSeriesType).max(maxSeriesType)).optional(),
		// 与季资料端点一致：0 = 未设置，其余只接受可写状态
		status: z
			.number()
			.int()
			.refine((id) => id === 0 || isWritableSeriesStatus(id), '状态无效')
			.optional(),
	})
	.optional();

const entryField = z
	.object({
		asEntry: z.boolean(),
		// 并入目标；`asEntry=true` 时服务端忽略并清空
		hostSeasonId: z.string().trim().max(64).optional(),
	})
	.optional();

/** 图集顺序即数组顺序；`grid` 与下载接口一样不可入库 */
const imageSizesField = z
	.array(z.enum(['large', 'common', 'medium', 'small']))
	.max(4)
	.optional();

/** 复用该系列 `.img` 里的已有图片：引用形如 `.img/x.jpg`，顺序即图集顺序 */
const imageRefsField = z.array(z.string().trim().min(1).max(200)).max(20).optional();

const seasonInputField = z.object({
	directoryName: directoryNameField,
	// 一个季最多由三个条目拼成（split cour），与同步预览的上限一致
	subjectIds: z.array(z.number().int().positive()).max(3),
	profile: profileField,
	entry: entryField,
	imageSizes: imageSizesField,
	imageRefs: imageRefsField,
});

export const libraryCreateSeriesSchema = z.object({
	// 允许根目录在 `getDirectories()` 中的下标；越界由编排层报「根目录下标无效」
	rootIndex: z.number().int().min(0),
	directoryName: directoryNameField,
	// 首季必填：季来自系列目录下的子目录扫描，只建系列会得到绑不了资料的壳
	season: seasonInputField,
	seriesProfile: profileField,
});

export const libraryCreateSeasonSchema = seasonInputField.extend({
	seriesId: z.string().min(1),
});
