import { isUndefined } from '@wang-yige/utils';
import type Koa from 'koa';
import { Context, Controller, HttpMethod, Singleton } from 'koa-use-decorator-router';
import { ServerRoot } from '~shared/server-route-config';
import { AdminOnly } from '~server/decorators/admin-only';
import { Validate } from '~server/decorators/validate';
import { settingsUpdateSchema } from '~server/src/schema/settings';
import {
	probeAi as probeAiEndpoint,
	probeBangumi as probeBangumiEndpoint,
	probeDownload as probeDownloadEndpoint,
} from '~server/src/settings/probe';
import { probeDownloadEngine as probeDownloadEngineEndpoint } from '~server/src/downloader/probe';
import { readSettings, toSettingsView, updateSettings } from '~server/src/settings/store';
import type { SettingsPatch } from '~server/src/settings/store';

/**
 * 用户设置（AI、Bangumi、下载源）。
 *
 * 这里的值来自用户自己，不随仓库分发；接口只回显脱敏视图，明文密钥不出服务端。
 * 保存后立即生效：读取方每次从设置存储取值，没有需要手动失效的进程缓存。
 */
@Singleton()
@Controller(ServerRoot.DATA)
export class SettingsController {
	/**
	 * 读取设置。
	 *
	 * 只是读，但回显 AI / Bangumi 配置（密钥脱敏到尾部四位，baseUrl、模型名、代理地址、
	 * Bangumi 用户名仍在），所以只给本机与管理设备——声明在方法上，不再依赖路径表特例。
	 */
	@AdminOnly()
	@HttpMethod.Get('/settings')
	public async getSettings(@Context() ctx: Koa.Context) {
		return ctx.Success(toSettingsView(await readSettings()));
	}

	@HttpMethod.Put('/settings')
	@Validate(() => settingsUpdateSchema)
	public async saveSettings(@Context() ctx: Koa.Context) {
		const patch = ctx.request.body as SettingsPatch;
		const settings = await updateSettings(patch);
		// 只记录改动了哪些字段，任何字段值（尤其是密钥）都不进日志
		ctx.log.info({ event: 'settings.updated', fields: changedFields(patch) }, 'User settings updated');
		return ctx.Success(toSettingsView(settings));
	}

	@HttpMethod.Post('/settings/ai/probe')
	public async probeAi(@Context() ctx: Koa.Context) {
		const result = await probeAiEndpoint();
		ctx.log.info({ event: 'settings.ai.probed', latencyMs: result.latencyMs }, 'AI endpoint probed');
		return ctx.Success(result);
	}

	@HttpMethod.Post('/settings/bangumi/probe')
	public async probeBangumi(@Context() ctx: Koa.Context) {
		const result = await probeBangumiEndpoint();
		ctx.log.info({ event: 'settings.bangumi.probed', latencyMs: result.latencyMs }, 'Bangumi endpoint probed');
		return ctx.Success(result);
	}

	/**
	 * 蜜柑连通性。
	 *
	 * 日志只记 host 与耗时：代理地址里可能带凭据，完整基址也没有补全排查的价值。
	 */
	@HttpMethod.Post('/settings/download/probe')
	public async probeDownload(@Context() ctx: Koa.Context) {
		const result = await probeDownloadEndpoint();
		ctx.log.info(
			{ event: 'settings.download.probed', host: result.host, latencyMs: result.latencyMs },
			'Download source probed',
		);
		return ctx.Success(result);
	}

	/**
	 * 下载器连通性（qBittorrent / aria2）。
	 *
	 * 探测会真的登录一次，因此密码错误在这一步就暴露，不用等第一次下载任务。
	 * 日志只记 kind 与 host：用户名密码与被封 IP 的完整地址都不进日志。
	 */
	@HttpMethod.Post('/settings/download/engine/probe')
	public async probeDownloadEngine(@Context() ctx: Koa.Context) {
		const result = await probeDownloadEngineEndpoint();
		ctx.log.info(
			{
				event: 'settings.download.engine.probed',
				kind: result.kind,
				host: result.host,
				latencyMs: result.latencyMs,
			},
			'Download engine probed',
		);
		return ctx.Success(result);
	}
}

/**
 * 只记录改动了哪些字段，任何字段值（尤其是密钥）都不进日志。
 *
 * 递归到叶子：`download.engine.password` 才是运维想看到的粒度，写成
 * `download.engine` 会把「改了密码」和「改了地址」混成一条。
 */
function changedFields(patch: SettingsPatch) {
	const fields: string[] = [];
	const walk = (value: unknown, prefix: string) => {
		if (isUndefined(value)) {
			return;
		}
		if (value && typeof value === 'object' && !Array.isArray(value)) {
			for (const [key, child] of Object.entries(value)) {
				walk(child, prefix ? `${prefix}.${key}` : key);
			}
			return;
		}
		if (prefix) {
			fields.push(prefix);
		}
	};
	walk(patch, '');
	return fields;
}
