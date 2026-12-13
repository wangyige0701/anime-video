import { z } from 'zod';

/**
 * 删除回收目录里的文件。
 *
 * 只收「哪个库根 + 哪些文件名」：路径由服务端按 `trashEpisodesDirOf()` 拼，
 * 客户端给不出任意路径。`names` 缺省表示清空该根（目录保留）；**显式空数组表示一个都不删**，
 * 避免「勾选被过滤空」被误当成「清空全部」。
 */
export const trashDeleteSchema = z.object({
	root: z.string().trim().min(1, '请指定库根目录'),
	names: z.array(z.string().trim().min(1)).max(5000).optional(),
});
