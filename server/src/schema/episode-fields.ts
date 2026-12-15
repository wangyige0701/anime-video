import { z } from 'zod';
import { EPISODE_KIND_MAX_LENGTH } from '~shared/episode-kind';

/**
 * 集字段写入参数。
 *
 * 标题允许为空：空标题表示恢复默认标题（文件名去掉扩展名），由数据层归一化。
 */

export const episodeTitleSchema = z.object({
	title: z.string().trim(),
});

export const episodeSortSchema = z.object({
	sort: z.number().int().min(1, '排序必须从 1 开始'),
});

/** null 清空独立集数数字，回退到当前排序；0 与小数都是合法集号。 */
export const episodeNumberSchema = z.object({
	episodeNumber: z.number().finite().min(0).nullable(),
});

/**
 * 集类型标记：`main` 表示清空，预设（special/ova/oad）与自定义文案都接受。
 * 空值与 `unmatched`（预览内部的未匹配占位）不是合法落库值；数据层再做一次归一化。
 */
export const episodeKindValue = z
	.string()
	.trim()
	.min(1, '集类型标记不能为空')
	.max(EPISODE_KIND_MAX_LENGTH, `集类型标记不能超过 ${EPISODE_KIND_MAX_LENGTH} 个字符`)
	.refine((value) => value.toLowerCase() !== 'unmatched', '集类型标记无效');

export const episodeKindSchema = z.object({
	kind: episodeKindValue,
});

/**
 * 「用季内已有文件换源」：只接受文件名，不接受路径。
 *
 * 路径由服务端按 `seasonId` 拼，客户端能传的只有「这一季目录里的哪个文件」；
 * 分隔符校验在解析层再做一次（`replaceEpisodeFromSeasonFile`）。
 */
export const episodeReplaceLocalSchema = z.object({
	name: z.string().trim().min(1, '请选择文件').max(255),
});
