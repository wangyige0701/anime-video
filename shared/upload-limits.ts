/**
 * 上传（分片、可续传）的边界。
 *
 * 与 `bangumi-search.ts` 同样的理由放共享层：前端要按服务端下发的 `chunkSize` 切片，
 * 也要在选文件时先拦一次体积，两边各写一份迟早会「页面能选、服务端 400」。
 *
 * 设计来源：`.workbuddy/design/05-download-upload.md` 5.1 / 5.3。
 * 图片的**单文件上限**不在这里——它沿用 `server.imageMaxDownloadBytes`（同一张图，
 * 下载与上传不该有两套上限），由服务端 schema 直接读配置。
 */

/** 视频分片 8MiB：本地 loopback 上一片几十毫秒，断点粒度足够细 */
export const UPLOAD_CHUNK_SIZE_VIDEO = 8 * 1024 * 1024;

/** 图片分片 1MiB：图片本来就只有几百 KB 到几 MB，8MiB 切不出第二片 */
export const UPLOAD_CHUNK_SIZE_IMAGE = 1024 * 1024;

/** 会话空闲多久算过期；每次写分片都会续期，长上传不会中途失效 */
export const UPLOAD_SESSION_TTL_MS = 30 * 60 * 1000;

/**
 * 同时存在的会话上限。
 *
 * 会话只在内存，没有这个上限就等于允许脚本无限建会话把内存刷满（每个会话几百字节，
 * 但「无界」本身是问题）。32 足够覆盖「一台电脑同时传几个文件 + 手机在传图」。
 */
export const UPLOAD_ACTIVE_SESSION_MAX = 32;

/** 单个视频上限 32GiB：够 4K 原盘一集，也不至于让一次误操作把磁盘写满 */
export const UPLOAD_VIDEO_MAX_BYTES = 32 * 1024 * 1024 * 1024;

/**
 * 单次分片请求的硬上限。
 *
 * 分片接口按 `index` 对位，理论上每片正好 `chunkSize`；留 64KiB 余量是为了容忍
 * 前端按字节流切片的边界误差，同时挡住「用分片接口一次传整个文件」（那等于绕过断点设计、
 * 也让内存与超时不可控）。
 */
export const UPLOAD_CHUNK_MAX_BYTES = UPLOAD_CHUNK_SIZE_VIDEO + 64 * 1024;
