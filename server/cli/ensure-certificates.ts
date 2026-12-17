import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createCertificates, readCertificateStatus, restrictCertificateKeys } from '~server/src/cert';
import { getCertificateDirectory } from '~server/src/cert/paths';

/**
 * 安装版启动服务前把证书补齐。
 *
 * 证书依然只由**显式动作**触发——托盘里点「启动服务」（桌面端就是 `cli start`），
 * 打包、构建、任意进程启动都不会生成；仓库里也不带任何证书。
 *
 * 只处理「CA 与服务器证书都不存在」这一种情况。已经存在的一律不碰：静默重签会把手机上
 * 信任过的那套 CA 换掉，所有设备都要重新配对。过期、缺一个、指纹不对都交给 `cert renew` /
 * `cert create --force`，那些是用户该做决定的事。
 *
 * 信任注册（`cert install`）不自动做：那一步会弹系统确认框，启动服务时突然弹窗比让浏览器
 * 提示一次不受信任更糟；CA 文件路径会打印出来，用户自己决定何时导入。
 *
 * 返回是否真的签发了，方便测试与日志判断，不参与控制流。
 */
export async function ensureDesktopCertificates() {
	if (process.env.ANIME_VIDEO_DESKTOP !== '1') {
		return false;
	}
	// 明文部署不需要证书；改成 http 的用户不该被这一步挡住
	if (__APP_CONFIG__.server.protocol !== 'https' && __APP_CONFIG__.web.protocol !== 'https') {
		return false;
	}

	// `ready` 是「四个文件（CA 证书/私钥、服务器证书/私钥）都在」的完整判断：
	// 齐全就一个字都不碰；缺一半时交给 `createCertificates` 的「缺什么补什么」，
	// 它不会覆盖已经存在的那一半
	const status = await readCertificateStatus({ skipTrustCheck: true });
	if (status.ready) {
		// 证书齐全不重签，但私钥权限每次启动都补一次：老版本创建的文件是继承 ACL，
		// 同机其它账户读得到 CA 私钥。失败只当没做成，不阻断启动。
		await restrictCertificateKeys();
		return false;
	}

	/*
	 * 独占创建锁文件，避免两个 start 同时首启时各签一套。
	 *
	 * 托盘连点、脚本与托盘撞在一起都可能触发两次 CLI，而签发要写四个文件、耗时几十毫秒，
	 * 窗口真实存在。抢不到锁说明另一个进程正在签，本次直接返回——它签完后服务自然能读到。
	 * 用 `wx` 由文件系统保证原子性；正常路径在 finally 里删除，进程被强杀留下的锁需要手动清理
	 * （只影响自动补签，`cert create` 仍然可用）。
	 */
	const directory = getCertificateDirectory();
	await mkdir(directory, { recursive: true });
	const lockFile = path.join(directory, '.creating');
	try {
		await writeFile(lockFile, String(process.pid), { flag: 'wx' });
	} catch {
		return false;
	}

	try {
		const result = await createCertificates();
		process.stdout.write(
			`首次启动：已签发 HTTPS 证书（${result.status.directory}）\n` +
				`浏览器首次访问需要信任 CA：执行 cert install，或手动导入 ${result.status.ca.path}\n`,
		);
		return true;
	} finally {
		await rm(lockFile, { force: true }).catch(() => {});
	}
}
