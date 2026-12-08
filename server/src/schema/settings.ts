import { z } from 'zod';
import { DOWNLOAD_ENGINE_KINDS, isAllowedEngineUrl, isAllowedMikanBaseUrl } from '~shared/download-defaults';
import { CONCURRENCY_MAX, CONCURRENCY_MIN, TIMEOUT_MAX, TIMEOUT_MIN } from '~shared/settings-limits';

/**
 * 用户设置接口参数。
 *
 * 所有字段可选：缺省表示不修改；空字符串表示清空。密钥的清空必须是显式动作，
 * 不跟随「空值恢复默认」的既有约定，避免用户清空输入框后误删已保存的凭据。
 */
const httpUrl = z
	.string()
	.trim()
	.max(500)
	.refine((value) => value === '' || /^https?:\/\//i.test(value), '必须是 http(s) 地址');

const proxy = z
	.string()
	.trim()
	.max(500)
	.refine((value) => value === '' || /^https?:\/\//i.test(value), '代理必须是 http(s) 地址');

/**
 * 蜜柑基址。
 *
 * 空串是「恢复默认」的合法输入（保存时由 store 落成默认域名），但一旦给了地址，
 * 就必须是白名单内的 https origin：这个值会被拼进真实请求，放开任意域名等于给接口
 * 一个 SSRF 跳板。所以这里同时校验协议、host 与「不带路径/端口」。
 */
const mikanBaseUrl = z
	.string()
	.trim()
	.max(500)
	.refine(
		(value) => value === '' || isAllowedMikanBaseUrl(value.replace(/\/+$/, '')),
		'必须是 https://mikanime.tv 或 https://mikanani.me（留空恢复默认）',
	);

// 边界取自 `shared/settings-limits`：与配置归一化、设置页输入框共用同一份数字。
// 提示里带上具体数值——装饰器只回传第一条问题，默认文案是英文的 "Too small"。
const timeout = z
	.number()
	.int('超时必须是整数毫秒数')
	.min(TIMEOUT_MIN, `超时不能小于 ${TIMEOUT_MIN} 毫秒`)
	.max(TIMEOUT_MAX, `超时不能大于 ${TIMEOUT_MAX} 毫秒`);

const concurrency = z
	.number()
	.int('并发数必须是整数')
	.min(CONCURRENCY_MIN, `并发数不能小于 ${CONCURRENCY_MIN}`)
	.max(CONCURRENCY_MAX, `并发数不能大于 ${CONCURRENCY_MAX}`);

/**
 * 下载器地址。
 *
 * 与蜜柑不同的信任前提：下载器在用户自己的机器或局域网里，host 无法预置白名单；
 * 但仍只允许 http(s) origin——`file:` 之类是给本机开洞，内嵌 `user:pass@` 会把凭据
 * 写进日志。空串表示「还没配」，是合法输入。
 */
const engineUrl = z
	.string()
	.trim()
	.max(500)
	.refine(
		(value) => value === '' || isAllowedEngineUrl(value.replace(/\/+$/, '')),
		'必须是不带路径的 http(s) 地址，例如 http://127.0.0.1:8080',
	);

export const settingsUpdateSchema = z
	.object({
		ai: z
			.object({
				baseUrl: httpUrl.optional(),
				apiKey: z.string().trim().max(500).optional(),
				model: z.string().trim().max(200).optional(),
				proxy: proxy.optional(),
				timeout: timeout.optional(),
				concurrency: concurrency.optional(),
			})
			.strict()
			.optional(),
		bangumi: z
			.object({
				baseUrl: httpUrl.optional(),
				userAgent: z.string().trim().min(1, 'User-Agent 不能为空').max(300).optional(),
				proxy: proxy.optional(),
				timeout: timeout.optional(),
				concurrency: concurrency.optional(),
			})
			.strict()
			.optional(),
		download: z
			.object({
				mikan: z
					.object({
						baseUrl: mikanBaseUrl.optional(),
						proxy: proxy.optional(),
						timeout: timeout.optional(),
						concurrency: concurrency.optional(),
					})
					.strict()
					.optional(),
				engine: z
					.object({
						kind: z.enum(DOWNLOAD_ENGINE_KINDS, { message: '未知的下载器类型' }).optional(),
						url: engineUrl.optional(),
						// 用户名密码不做字符集限制：qB / aria2 都允许任意字符串，收紧只会挡住合法配置
						username: z.string().trim().max(200).optional(),
						password: z.string().max(500).optional(),
					})
					.strict()
					.optional(),
			})
			.strict()
			.optional(),
	})
	.strict();
