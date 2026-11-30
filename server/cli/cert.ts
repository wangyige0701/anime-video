import type { Command } from 'commander';
import { readCertificateStatus, type CertificateStatus, type CertificateEntry } from '~server/src/cert';

/**
 * 证书管理命令。
 *
 * 签发只通过显式命令触发，不在启动或打包时自动执行：证书与私钥属于「这台机器的一份状态」，
 * 由用户决定何时创建、何时重签，构建产物里不携带任何证书。
 */
export function addCertificateCommands(program: Command) {
	const command = program.command('cert').description('管理 HTTPS 证书（签发、状态、系统信任）');

	command
		.command('create')
		.description('签发 CA 与服务器证书；已存在时报错，避免覆盖已信任的那一套')
		.option('--force', '只重签服务器证书，CA 保持不变')
		.option('--new-ca', '连 CA 一起重建，客户端需要重新导入')
		.option('--json', '以 JSON 输出结果')
		.action(async (options: { force?: boolean; newCa?: boolean; json?: boolean }) => {
			const { createCertificates } = await import('~server/src/cert');
			const result = await createCertificates({ force: options.force, newCa: options.newCa });
			if (options.json) {
				writeJson(result);
				return;
			}
			printStatus(result.status);
			if (result.replacedAuthority) {
				process.stdout.write('\nCA 已重建：安装过旧 CA 的设备需要重新导入 ca.crt 并重新配对。\n');
			}
			process.stdout.write('\n下一步：`cert install` 把 CA 注册到当前用户根存储，浏览器才会信任。\n');
		});

	command
		.command('renew')
		.description('按当前网卡地址重签服务器证书（CA 不变，客户端无感）')
		.option('--json', '以 JSON 输出结果')
		.action(async (options: { json?: boolean }) => {
			const { createCertificates } = await import('~server/src/cert');
			const result = await createCertificates({ force: true });
			if (options.json) {
				writeJson(result.status);
				return;
			}
			process.stdout.write('服务器证书已重签，CA 未变。\n\n');
			printStatus(result.status);
		});

	command
		.command('status')
		.description('查看证书文件、覆盖地址、有效期与系统信任状态')
		.option('--json', '以 JSON 输出结果')
		.action(async (options: { json?: boolean }) => {
			const status = await readCertificateStatus();
			if (options.json) {
				writeJson(status);
				return;
			}
			printStatus(status);
		});

	command
		.command('install')
		.description('把 CA 注册到当前用户根存储（不需要管理员权限）')
		.option('--json', '以 JSON 输出结果')
		.action(async (options: { json?: boolean }) => {
			const { installCa, readCertificateStatus: read } = await import('~server/src/cert');
			const result = await installCa();
			if (options.json) {
				writeJson(result);
				return;
			}
			if (!result.supported || !result.ok) {
				throw new Error(result.supported ? `注册失败：${lastLine(result.detail)}` : result.reason);
			}
			process.stdout.write('CA 已注册到当前用户根存储。重新打开浏览器即可生效（Firefox 需单独导入）。\n');
			printTrust(await read());
		});

	command
		.command('remove')
		.description('从当前用户根存储移除 CA')
		.option('--json', '以 JSON 输出结果')
		.action(async (options: { json?: boolean }) => {
			const { removeCa } = await import('~server/src/cert');
			const result = await removeCa();
			if (options.json) {
				writeJson(result);
				return;
			}
			if (!result.supported || !result.ok) {
				throw new Error(result.supported ? `移除失败：${lastLine(result.detail)}` : result.reason);
			}
			process.stdout.write('CA 已从当前用户根存储移除。\n');
		});
}

function printStatus(status: CertificateStatus) {
	process.stdout.write(`证书目录  ${status.directory}\n`);
	process.stdout.write(`CA        ${describe(status.ca)}\n`);
	process.stdout.write(`服务器    ${describe(status.server)}\n`);
	process.stdout.write(`覆盖地址  ${status.server.hosts?.join(', ') ?? '-'}\n`);
	process.stdout.write(`有效期    CA ${status.validity.caDays} 天 / 服务器证书 ${status.validity.serverDays} 天\n`);
	printTrust(status);
	if (status.problems.length) {
		process.stdout.write('\n提示：\n');
		for (const problem of status.problems) {
			process.stdout.write(`  - ${problem}\n`);
		}
		return;
	}
	if (status.ready) {
		process.stdout.write('\n状态正常。\n');
	}
}

function printTrust(status: CertificateStatus) {
	if (status.ca.trusted === null) {
		process.stdout.write(`系统信任  ${status.trustStoreSupported ? '未知' : '不支持自动注册'}\n`);
		return;
	}
	process.stdout.write(`系统信任  ${status.ca.trusted ? '已注册' : '未注册（浏览器会提示不受信任）'}\n`);
}

function describe(entry: CertificateEntry) {
	if (!entry.exists) {
		return `缺失（${entry.path}）`;
	}
	const parts = [`指纹 ${shorten(entry.thumbprint)}`];
	if (entry.notAfter) {
		parts.push(`至 ${entry.notAfter.slice(0, 10)}`);
	}
	if (entry.remainingDays !== null) {
		parts.push(`剩余 ${Math.max(entry.remainingDays, 0)} 天`);
	}
	return parts.join('  ');
}

function shorten(thumbprint: string | null) {
	return thumbprint ? `${thumbprint.slice(0, 16)}…` : '-';
}

function lastLine(detail: string) {
	const lines = detail.split(/\r?\n/).filter((line) => line.trim());
	return lines.length ? lines[lines.length - 1]!.trim() : '未知原因';
}

function writeJson(value: unknown) {
	process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
