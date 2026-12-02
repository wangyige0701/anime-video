import type { Command } from 'commander';
import type { PairingScope } from '~shared/pairing';
import packageJson from '../package.json';

/**
 * 配对管理命令。
 *
 * 只读写本机数据目录里的配对状态，不起进程、不经过 manager：面板与排障都要在服务
 * 没启动时也能用。
 */
export function addPairingCommands(program: Command) {
	const command = program.command('pair').description('管理局域网设备配对（配对码、已配对设备）');

	command
		.command('code')
		.description('显示当前配对码，不存在或已过期时生成新的')
		.option('--admin', '生成管理码：用它配对的设备可以修改片库数据与 AI / Bangumi 配置')
		.option('--json', '以 JSON 输出结果')
		.action(async (options: { json?: boolean; admin?: boolean }) => {
			const { getPairingCode, getPairingSummary } = await import('~server/src/pairing/store');
			const ttlSeconds = __APP_CONFIG__.pairing.codeTtlSeconds;
			const scope: PairingScope = options.admin ? 'admin' : 'read';
			const { value, expiresAt } = await getPairingCode(ttlSeconds * 1000, scope);
			if (options.json) {
				// 桌面面板一次调用就够：码、权限、剩余时间、已配对数量、是否启用
				const summary = await getPairingSummary();
				writeJson({
					code: value,
					expiresAt,
					ttlSeconds,
					scope,
					enabled: __APP_CONFIG__.pairing.enabled,
					tokenCount: summary.tokenCount,
					adminTokenCount: summary.adminTokenCount,
				});
				return;
			}
			process.stdout.write(`配对码  ${value}\n`);
			process.stdout.write(`权限    ${scope === 'admin' ? '管理（可修改片库与配置）' : '只读（浏览与播放）'}\n`);
			process.stdout.write(`有效期  ${formatRemaining(expiresAt - Date.now())}\n`);
			process.stdout.write(
				`\n在客户端输入这 6 位数字即可完成配对；用过一次即失效。${
					scope === 'admin' ? '\n管理码只在需要从另一台电脑管理时使用（如 NAS 部署），日常设备用只读码。' : ''
				}\n`,
			);
		});

	command
		.command('status')
		.description('查看配对开关、已配对设备数与配对码状态')
		.option('--json', '以 JSON 输出结果')
		.action(async (options: { json?: boolean }) => {
			const { getPairingSummary } = await import('~server/src/pairing/store');
			const summary = await getPairingSummary();
			const config = __APP_CONFIG__;
			const payload = {
				enabled: config.pairing.enabled,
				discovery: { enabled: config.discovery.enabled, port: config.discovery.port },
				tokenCount: summary.tokenCount,
				codeExpiresAt: summary.codeExpiresAt,
				version: packageJson.version,
			};
			if (options.json) {
				writeJson(payload);
				return;
			}
			process.stdout.write(`配对校验  ${config.pairing.enabled ? '已开启' : '已关闭'}\n`);
			process.stdout.write(
				`发现服务  ${config.discovery.enabled ? `已开启（UDP ${config.discovery.port}）` : '已关闭'}\n`,
			);
			process.stdout.write(`已配对    ${summary.tokenCount} 台设备\n`);
			if (summary.adminTokenCount > 0) {
				process.stdout.write(`其中管理  ${summary.adminTokenCount} 台（可修改片库与配置）\n`);
			}
			process.stdout.write(
				`配对码    ${summary.codeExpiresAt ? `有效，剩余 ${formatRemaining(summary.codeExpiresAt - Date.now())}` : '未生成或已过期'}\n`,
			);
		});

	command
		.command('reset')
		.description('清除全部已配对设备与当前配对码')
		.option('--json', '以 JSON 输出结果')
		.action(async (options: { json?: boolean }) => {
			const { revokeTokens } = await import('~server/src/pairing/store');
			const revoked = await revokeTokens();
			if (options.json) {
				writeJson({ revoked });
				return;
			}
			process.stdout.write(`已清除 ${revoked} 台设备的配对。所有客户端需要重新配对。\n`);
		});
}

function formatRemaining(milliseconds: number) {
	const totalSeconds = Math.max(Math.floor(milliseconds / 1000), 0);
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = totalSeconds % 60;
	return `${minutes} 分 ${String(seconds).padStart(2, '0')} 秒`;
}

function writeJson(value: unknown) {
	process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
