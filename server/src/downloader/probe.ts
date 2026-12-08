/**
 * 下载器连通性探测。
 *
 * 与蜜柑探测同一套语义：不做重试、不回显上游报文，只回答「这组配置现在能不能用」。
 * 探测**必然触发一次登录**（qB 的 `webapiVersion` 需要会话），因此它同时验证了
 * 地址、用户名、密码三件事——这正是设置页「测试连接」要的。
 */
import { Status } from '~shared/http-status';
import { engineHostOf, isAllowedEngineUrl } from '~shared/download-defaults';
import { ApiError } from '~server/src/error';
import { isDownloadEngineConfigured, readSettings } from '~server/src/settings/store';
import { engineFromSettings } from './index';

export interface EngineProbeResult {
	ok: true;
	latencyMs: number;
	detail: string;
	/** 引擎类型与 host；不含凭据 */
	kind: string;
	host: string;
}

export async function probeDownloadEngine(): Promise<EngineProbeResult> {
	const settings = await readSettings();
	const { engine } = settings.download;
	if (engine.kind === 'none') {
		throw probeError('还没有选择下载器：可选 qBittorrent 或 aria2');
	}
	if (!engine.url) {
		throw probeError('下载器地址为空，请先填写');
	}
	if (!isAllowedEngineUrl(engine.url)) {
		throw probeError('下载器地址不合法：需要不带路径的 http(s) 地址，例如 http://127.0.0.1:8080');
	}
	if (!isDownloadEngineConfigured(settings)) {
		throw probeError('下载器配置不完整');
	}

	const adapter = engineFromSettings(settings);
	if (!adapter) {
		throw probeError('下载器配置不完整');
	}

	const startedAt = performance.now();
	try {
		const detail = await adapter.probe();
		return {
			ok: true,
			latencyMs: Math.round(performance.now() - startedAt),
			detail,
			kind: engine.kind,
			host: engineHostOf(engine.url),
		};
	} catch (error) {
		// 适配器给出的已经是可读文案（登录失败 / 连不上 / RPC 鉴权），原样透出
		if (error instanceof ApiError) {
			throw error;
		}
		const reason = error instanceof Error ? error.message : String(error);
		throw probeError(`无法连接下载器：${reason}`);
	}
}

function probeError(message: string) {
	return new ApiError(Status.Failed, message, message);
}
