import { z } from 'zod';

/**
 * 资源搜索与磁力解析的入参。
 *
 * 两条硬约束都写在这里，而不是留给调用方自觉：
 * 1. 搜索的关键词可以为空（用季标题兜底），但长度有上限，不能把整段文本塞进 query；
 * 2. 解析**只接受 `providerId + hash`**，绝不接受 URL——这个接口会拼真实请求，
 *    接受地址等于把它变成 SSRF 跳板（见设计 04 第七节）。
 */

export const sourceSearchSchema = z
	.object({
		/** 留空时用季标题作为关键词 */
		keyword: z.string().trim().max(100).optional(),
	})
	.strict();

export const sourceResolveSchema = z
	.object({
		providerId: z.literal('mikan'),
		/** infohash：40 位小写 hex，与 RSS 链接末段一致 */
		hash: z
			.string()
			.trim()
			.regex(/^[a-f0-9]{40}$/, '资源标识必须是 40 位十六进制字符'),
	})
	.strict();
