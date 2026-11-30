/**
 * 应用级异步存储接口。
 *
 * 只约定「键 + JSON 值」的读写，不关心底层是 localStorage、IndexedDB
 * 还是桌面/移动端的原生存储。实现必须自行吞掉底层异常：
 * 存储不可用（隐私模式、配额已满、原生桥未就绪）不应影响播放和页面渲染。
 *
 * 入口统一从 `@/storage` 导入，不要在业务代码里直接访问 localStorage，
 * 否则后续切换实现时需要逐个改调用点。
 */
export interface AppStorage {
	/** 读取键对应的值；键不存在、内容损坏或存储不可用时返回 undefined */
	get<T>(key: string): Promise<T | undefined>;
	/** 写入键值；失败时静默忽略，不阻塞调用方 */
	set<T>(key: string, value: T): Promise<void>;
	/** 删除键；键不存在时也应正常返回 */
	remove(key: string): Promise<void>;
}
