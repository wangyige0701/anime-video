/**
 * 库内目录名与图片引用前缀的唯一来源。
 *
 * 这些名字同时出现在服务端建目录、图片命名、引用校验与前端引用拼接里，分散写死时
 * 改一处就会漏另一处。集中到这里，并且**只导出字符串、不 import 任何模块**：
 * 图片哈希 worker（`server/src/image-worker.mjs`）若需要目录名，可以直接引用本文件，
 * 不会把 `paths.ts` 里的 `fs` / `child_process` 之类依赖带进 worker 包。
 *
 * 点开头是为了让扫描跳过、Linux 上天然隐藏；Windows 的隐藏属性另由 `ensureHidden()` 补。
 */

/** 每个允许根目录下的库数据目录（库文件、备份、id 映射、锁） */
export const DATA_DIR_NAME = '.data';

/** 系列目录下的图片库；内容需能在资源管理器里手动整理，目录本身是隐藏目录 */
export const IMAGE_DIR_NAME = '.img';

/** 换源下来的旧视频暂存目录（库根下） */
export const TRASH_DIR_NAME = '.trash';

/** 图片引用的前缀（`${IMAGE_DIR_NAME}/`），图集里存的就是「前缀 + 文件名」 */
export const IMAGE_REFERENCE_PREFIX = `${IMAGE_DIR_NAME}/`;
