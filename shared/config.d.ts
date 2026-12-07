export interface AppConfig {
	/**
	 * 桌面应用配置。
	 */
	application: {
		/**
		 * 发布桌面程序文件名（不含扩展名）。
		 */
		executableName: string;
		appUserModelId: string;
	};

	/**
	 * 发布运行时配置。
	 */
	runtime: {
		/**
		 * 发布时下载的 Node.js 版本。
		 */
		nodeVersion: string;
		/**
		 * Node.js 发布包镜像地址。
		 */
		nodeMirror: string;
		/**
		 * Node.js 压缩包 SHA256；为空时从镜像校验文件读取。
		 */
		nodeSha256: string;
	};

	/**
	 * Koa API 服务配置。
	 */
	server: {
		/**
		 * 服务协议。
		 */
		protocol: string;
		/**
		 * 监听地址及对外访问主机名。
		 */
		host: string;
		/**
		 * API 服务端口。
		 */
		port: number;
		/**
		 * 配置文件名前缀。
		 */
		videoConfigPrefix: string;
		/**
		 * 视频数据索引文件名。
		 */
		dataFile: string;
		/**
		 * 允许作为系列图片的文件扩展名。
		 */
		allowedImageExtensions: string[];
		/**
		 * 允许作为视频的文件扩展名。
		 */
		allowedVideoExtensions: string[];
		/**
		 * 数据文件保存防抖延迟（毫秒）。
		 */
		dataFileSaveDelay: number;
		/**
		 * 是否信任前置反向代理。
		 *
		 * 开启后：1) `Host` 白名单额外接受 `allowedProxyHosts`；2) `localOnly` 不再用源地址
		 * 判定「本机」，写操作只认 admin 权限的设备。默认关闭；PC 直连不要打开。
		 */
		trustProxy: boolean;
		/**
		 * 反向代理对外暴露的主机名（不含端口）。只在 `trustProxy=true` 时参与 `Host` 校验。
		 */
		allowedProxyHosts: string[];
		/**
		 * 同步时单张图片的下载上限（字节）。
		 *
		 * 只约束从 Bangumi 拉取的封面：超过即中止，不把整个响应读进内存再判断。
		 */
		imageMaxDownloadBytes: number;
		/**
		 * 同步时单张图片的像素上限（宽 × 高）。
		 *
		 * 用图片头解析出的真实尺寸判断，避免小体积的「解压炸弹」图在高倍缩放时吃掉内存。
		 */
		imageMaxPixels: number;
		/**
		 * 写入类操作要求的磁盘剩余空间下限（字节）。
		 *
		 * 新建目录、图片下载、上传分片在开始之前先比对一次：空间耗尽时半途而废
		 * （目录建了、图下一半）比直接拒绝更难受。默认 2GiB。
		 */
		diskFreeMinBytes: number;
	};

	/**
	 * 日志落盘与缓冲配置。
	 */
	logging: {
		/**
		 * 日志根目录。
		 */
		directory: string;
		/**
		 * 是否启用文件落盘。
		 */
		fileEnabled: boolean;
		/**
		 * 允许的日志 component 目录。
		 */
		components: string[];
		/**
		 * 允许的日志 source 文件名。
		 */
		sources: string[];
		/**
		 * HTTP 事件到 source 的精确映射。
		 */
		httpEventSource: Record<string, string>;
		/**
		 * HTTP 业务事件前缀。
		 */
		httpBusinessPrefixes: string[];
		/**
		 * 单个日志文件最大字节数。
		 */
		fileMaxBytes: number;
		/**
		 * 日志保留天数；0 禁用过期清理。
		 */
		retentionDays: number;
		/**
		 * 主线程待写及在途日志的字节上限，过载时丢弃新记录并告警。
		 */
		maxQueueBytes: number;
		/**
		 * transport 内存缓冲大小。
		 */
		bufferBytes: number;
		/**
		 * 低流量缓冲的定时提交间隔（毫秒），不包含排队和磁盘耗时。
		 */
		flushIntervalMs: number;
	};

	/**
	 * Web 静态文件及开发代理服务配置。
	 */
	web: {
		/**
		 * Web 服务协议。
		 */
		protocol: string;
		/**
		 * Web 服务主机名。
		 */
		host: string;
		/**
		 * Web 服务端口。
		 */
		port: number;
		/**
		 * Vite 开发服务器端口。
		 */
		devWebPort: number;
		/**
		 * Web 静态资源目录。
		 */
		webBundleDir: string;
		/**
		 * 安装包下载目录，相对应用数据目录解析。
		 */
		downloadDir: string;
	};

	/**
	 * 局域网发现（UDP 广播）配置。
	 */
	discovery: {
		/**
		 * 是否在 API 进程内应答 UDP 发现广播。
		 */
		enabled: boolean;
		/**
		 * 发现广播端口（UDP）。
		 */
		port: number;
	};

	/**
	 * 设备配对配置。
	 */
	pairing: {
		/**
		 * 是否允许局域网设备访问。
		 *
		 * 开启时局域网设备必须持有配对 token；关闭后只有运行服务的电脑能访问，
		 * 局域网一律 403——**不会**退回「局域网免配对」的开放状态。
		 */
		enabled: boolean;
		/**
		 * 配对码有效期（秒）。
		 */
		codeTtlSeconds: number;
	};

	/**
	 * HLS 播放列表、分片及预览图配置。
	 */
	hls: {
		/**
		 * 各类 m3u8 播放列表的文件名（不含扩展名）。
		 */
		masterM3u8Name: string;
		mediaM3u8Name: string;
		subtitleM3u8Name: string;
		imageM3u8Name: string;
		/**
		 * 全局 HLS 分片任务并发数。
		 */
		globalSegmentConcurrency: number;
		/**
		 * 视频分片的最短时长（秒）。
		 */
		segmentMinDuration: number;
		/**
		 * HLS 转码上下文池大小。
		 */
		contextPoolSize: number;
		/**
		 * 预览图生成的最大并发数。
		 */
		imageMaxConcurrency: number;
		/**
		 * 预览图输出尺寸（像素）。
		 */
		imageOutputWidth: number;
		imageOutputHeight: number;
		/**
		 * 单个预览图分片的最大大小（字节）。
		 */
		imageMaxSegmentBytes: number;
		/**
		 * 单张 JPEG 预览图的最大大小（字节）。
		 */
		imageMaxJpegBytes: number;
		/**
		 * 预览图缓存的最大总大小（字节）。
		 */
		imageMaxCacheBytes: number;
	};
}
