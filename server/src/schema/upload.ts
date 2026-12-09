import { z } from 'zod';
import { UPLOAD_VIDEO_MAX_BYTES } from '~shared/upload-limits';

/**
 * 上传会话的入参。
 *
 * `kind` 决定「目标从哪来」与「体积上限」：视频挂在季上（`seasonId`），图片挂在系列上
 * （`seriesId`）。用判别联合而不是「两个可选字段 + refine」——后者能把 `kind=video`
 * 却没有 `seasonId` 这种组合放进来，错误信息也只能是一句笼统的「参数不合法」。
 *
 * `fileName` 这里只挡明显异常（空、超长）；真正的命名策略是 `normalizeEntryName()`
 * （非法字符、保留名、80 字符上限、结尾点空格），它抛的错带具体原因，比 zod 的通用文案有用。
 * 两处都做与新建目录一致：不是把规则抄两遍，而是先筛掉一眼不对的输入。
 */

const SERVER = __APP_CONFIG__.server;

const idField = z.string().trim().min(1, 'id 不能为空').max(64);
const fileNameField = z.string().trim().min(1, '文件名不能为空').max(255);

const videoSessionField = z.object({
	kind: z.literal('video'),
	seasonId: idField,
	fileName: fileNameField,
	/**
	 * 换源：要替换掉的集 id。
	 *
	 * 有值时这次上传**不新增集**，而是「同一次写入里删旧行、插新行、迁移 id」；
	 * 目标季仍由 `seasonId` 给出，服务端会校验该集确实属于这一季。
	 */
	replaceEpisodeId: idField.optional(),
	/**
	 * 绑定到空集占位（`slot-5`）。
	 *
	 * 有值时这次上传的文件名由占位的集号与标题生成，落位后占位消失——用户点的是
	 * 「给第 5 集补一个文件」，不该因为选的文件叫 `[组名] 作品 - 00.mkv` 就变成第 0 话。
	 */
	slotId: z
		.string()
		.trim()
		.min(1)
		.max(64)
		.refine((value) => /^slot-\d+$/.test(value), '占位 id 不合法')
		.optional(),
	/** 新片源标识，形如 `mikan:<infohash>`；本地上传写 `upload`，缺省按 `upload` 处理 */
	sourceId: z.string().trim().max(120).optional(),
	size: z
		.number()
		.int('文件大小必须是整数')
		.positive('文件大小必须大于 0')
		.max(UPLOAD_VIDEO_MAX_BYTES, '视频超过单个文件上限'),
});

/** 图片与下载共用同一个上限：同一张图，上传与下载不该有两套边界 */
const imageSessionField = z.object({
	kind: z.literal('image'),
	seriesId: idField,
	fileName: fileNameField,
	size: z
		.number()
		.int('文件大小必须是整数')
		.positive('文件大小必须大于 0')
		.max(SERVER.imageMaxDownloadBytes, '图片超过单个文件上限'),
});

export const uploadSessionSchema = z.discriminatedUnion('kind', [videoSessionField, imageSessionField]);

export type UploadSessionInput = z.infer<typeof uploadSessionSchema>;

/**
 * 图片入库：把一批已经传完的图片会话落位成系列图集里的引用。
 *
 * 一次最多 20 张，与「新建季复用已有图片」的上限一致；元素是会话 id，不是文件名——
 * 目标与大小都在会话里记着，客户端给不了路径。
 */
export const imageUploadCompleteSchema = z.object({
	uploadIds: z.array(z.string().trim().min(1).max(64)).min(1, '至少要给一个上传会话').max(20),
});

export type ImageUploadCompleteInput = z.infer<typeof imageUploadCompleteSchema>;
