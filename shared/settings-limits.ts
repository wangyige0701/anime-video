/**
 * 用户设置里数值字段的边界与默认值。
 *
 * 服务端参数校验、配置归一化、设置页输入框必须共用这一份数字：三处各写一份时，
 * 改边界很容易漏掉某一边，出现「页面能填、保存却被拒」或「填了没生效」的错位。
 *
 * 不依赖 Node 与浏览器 API，两端都能导入。
 */

/** 并发数下界：保证至少能顺序执行 */
export const CONCURRENCY_MIN = 1;
/** 并发数上界：避免一次把上游打满 */
export const CONCURRENCY_MAX = 16;

/** 超时下界，毫秒 */
export const TIMEOUT_MIN = 1000;
/** 超时上界，毫秒 */
export const TIMEOUT_MAX = 300000;

/** 与 `DEFAULT_SETTINGS` 保持一致；前端在设置视图缺失时用它回退表单初始值 */
export const DEFAULT_AI_CONCURRENCY = 2;
export const DEFAULT_BANGUMI_CONCURRENCY = 3;
export const DEFAULT_AI_TIMEOUT = 60000;
export const DEFAULT_BANGUMI_TIMEOUT = 15000;
