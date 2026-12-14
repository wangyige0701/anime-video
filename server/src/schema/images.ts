import { z } from 'zod';
import { BANGUMI_IMAGE_SUBJECTS_MAX } from '~shared/bangumi-images';

/**
 * 图片引用数组。
 *
 * 元素是相对系列目录的引用名（`.img/x.jpg`），不是绝对路径；是否存在、是否落在 `.img` 内
 * 由数据层统一校验（需要实体与磁盘），这里只保证非空字符串。
 */
export const imageRefsSchema = z.object({
	images: z.array(z.string().trim().min(1, '图片引用不能为空')),
});

/**
 * 图片顺序。
 *
 * 元素是绝对路径（与详情 DTO 的 `mergedImageOrder` 同形）：同一张图在不同系列目录下可能同名，
 * 只有路径能唯一定位。不属于可见集合的路径由数据层跳过，空数组合法。
 */
export const imageOrderSchema = z.object({
	images: z.array(z.string().trim().min(1, '图片路径不能为空')),
});

/**
 * 批量下载 Bangumi 封面。
 *
 * 只接受条目 id 与尺寸名：图片地址由服务端按条目详情解析，前端传 URL 等于把
 * 「只允许 bgm.tv」这条白名单交给了调用方。条目上限取 `shared/bangumi-images.ts`——
 * 前端 `splitDownloadGroups()` 按同一个数字分批，各写一份改一处就会两边错位。
 * 具体归一化（去重、丢弃未知尺寸）在编排层完成。
 */
export const bangumiImageDownloadSchema = z.object({
	subjectIds: z.array(z.number().int().positive()).min(1).max(BANGUMI_IMAGE_SUBJECTS_MAX),
	sizes: z
		.array(z.enum(['large', 'common', 'medium', 'small']))
		.min(1)
		.max(4),
});
