import { z } from 'zod';
import { infohashOf } from '~server/src/downloader/magnet';

export type DownloadCreateInput = {
	kind: 'ingest' | 'replace';
	seasonId: string;
	episodeId?: string;
	/** 空集占位：落位时按占位的集号/标题命名，落完把占位消掉 */
	slotId?: string;
	magnet: string;
	title?: string;
};

/**
 * 创建下载任务的入参。
 *
 * 与上传同一套边界：**目标只由 id 反查**（`seasonId` / `episodeId`），`sellPath` 一类
 * 写盘位置绝不接受客户端给值——那等于给接口一个任意写文件的入口。
 *
 * 磁力本身是客户端给的（来自之前的搜索/解析结果），因此只做「像个 BT 磁力」的校验：
 * 长度上限 + 必须含合法的 infohash。真正的可信性靠的是它必须由本机管理员发起。
 */
export const downloadCreateSchema = z
	.object({
		kind: z.enum(['ingest', 'replace']),
		seasonId: z.string().trim().min(1).max(200),
		episodeId: z.string().trim().min(1).max(200).optional(),
		/**
		 * 空集占位 id（`slot-5`）。
		 *
		 * 只允许和 `ingest` 一起用：换源已经有目标集，再给占位就是两个目标。
		 * 落位时用它算文件名，因此「下到第 5 集」不会变成「多出第 0 话」。
		 */
		slotId: z
			.string()
			.trim()
			.min(1)
			.max(64)
			.refine((value) => /^slot-\d+$/.test(value), '占位 id 不合法')
			.optional(),
		magnet: z
			.string()
			.trim()
			.max(4096, '磁力链接过长')
			.refine((value) => value.startsWith('magnet:?'), '必须是 magnet: 链接')
			.refine((value) => Boolean(infohashOf(value)), '磁力里没有合法的 infohash'),
		/** 仅用于展示与任务列表，服务端不据此命名 */
		title: z.string().trim().max(300).optional(),
	})
	.strict()
	.superRefine((value, ctx) => {
		if (value.kind === 'replace' && !value.episodeId) {
			ctx.addIssue({
				code: 'custom',
				path: ['episodeId'],
				message: '换源必须指定要替换的集',
			});
		}
		if (value.kind === 'ingest' && value.episodeId) {
			ctx.addIssue({
				code: 'custom',
				path: ['episodeId'],
				message: '新增集不应带 episodeId',
			});
		}
		if (value.kind === 'replace' && value.slotId) {
			ctx.addIssue({
				code: 'custom',
				path: ['slotId'],
				message: '换源不应带空集占位',
			});
		}
	});
