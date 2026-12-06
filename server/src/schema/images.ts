import { z } from 'zod';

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
