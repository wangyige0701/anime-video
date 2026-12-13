import { z } from 'zod';
import { IMAGE_REFERENCE_PREFIX } from '~shared/library-dirs';

/**
 * 清理零引用图片的入参。
 *
 * 只接受「系列 id + `.img/<文件名>`」这样的成对条目：
 *
 * - **不接受绝对路径**：那等于给接口一个任意删文件的入口。服务端自己用系列目录拼，
 *   并在删除前复核拼出来的路径确实落在该系列的 `.img` 下；
 * - 文件名只允许 `.img/` 的直接子文件（不含分隔符），排除 `.img/../x` 这类写法；
 * - 条目数有上限：界面只会提交一次扫描看到的东西，超过就是有人在构造请求。
 */
export const imagePruneSchema = z.object({
	items: z
		.array(
			z.object({
				seriesId: z.string().trim().min(1).max(128),
				name: z
					.string()
					.trim()
					.max(256)
					.refine(
						(value) =>
							value.startsWith(IMAGE_REFERENCE_PREFIX) &&
							!/[/\\]/.test(value.slice(IMAGE_REFERENCE_PREFIX.length)),
						`${IMAGE_REFERENCE_PREFIX} 下的文件名不合法`,
					),
			}),
		)
		.min(1)
		.max(5000),
});

export type ImagePruneInput = z.infer<typeof imagePruneSchema>;
