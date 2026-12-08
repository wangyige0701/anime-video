export enum Status {
	Success = 200,
	/** 无响应体：CORS 预检成功即结束，不需要 JSON 封装 */
	NoContent = 204,
	Failed = 400,
	Unauthorized = 401,
	Forbidden = 403,
	NotFound = 404,
	/** 路径存在但方法不被支持（下载页只认 GET/HEAD） */
	MethodNotAllowed = 405,
	/** 目标已存在或状态冲突（同名目录、上传文件名重复） */
	Conflict = 409,
	/** 资源曾经存在但已失效（上传会话过期或服务重启后丢失） */
	Gone = 410,
	/** 短时间内的重复操作超过上限（新建、上传会话、下载），响应里带剩余秒数 */
	TooManyRequests = 429,
	InternalServerError = 500,
	/** 上游服务不可用，例如第三方接口返回异常或无法连接 */
	BadGateway = 502,
	/** 本服务暂时不可用，例如缺少必要配置、依赖未就绪 */
	ServiceUnavailable = 503,
	/** 上游服务响应超时 */
	GatewayTimeout = 504,
	/** 磁盘剩余空间不足，拒绝写入类操作（图片下载、上传、创建目录） */
	InsufficientStorage = 507,
}
