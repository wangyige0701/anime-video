/**
 * 把文件权限收紧到「只有当前用户可读写」。
 *
 * 应用数据目录里的三份文件是本机凭据：`settings.json`（AI 密钥、下载器密码）、
 * `certs/*.key`（CA 与服务器私钥）、`pairing.json`（当前配对码 + token 哈希）。
 * Windows 下它们的 ACL 默认**继承自父目录**——同一台机器的其它账户（以及能来本机
 * 操作的任何进程身份）读得到；拿到 CA 私钥就能对本机 HTTPS 做中间人。
 *
 * POSIX 下 `writeFile(..., { mode: 0o600 })` 只在**创建那一刻**生效，而落盘流程是
 * 「写临时文件 → rename」，rename 之后文件就是新 inode、mode 回到默认值。所以两者
 * 都必须在每次写完之后再收紧一次，而不是只在创建时设一次。
 *
 * 失败只返回 `false`，不抛错、不阻断业务：FAT32/exFAT 与部分网络共享不支持 ACL，
 * 精简系统可能没有 `icacls`，这些都不该让「保存设置」直接失败。与 `markHidden()`
 * 同一套取舍——只防误读，不是安全边界。
 */
import { chmod } from 'node:fs/promises';
import { spawn } from 'node:child_process';

/** `icacls` 正常几十毫秒；超过这个时间按失败处理，别让保存流程卡住 */
const TIMEOUT_MS = 3000;

/**
 * @param target 已存在的文件绝对路径（不存在时返回 `false`，由调用方忽略）
 * @returns 是否确认收紧成功；`false` 不代表文件不可用
 */
export async function restrictFileToOwner(target: string): Promise<boolean> {
	if (process.platform !== 'win32') {
		return await chmod(target, 0o600).then(
			() => true,
			() => false,
		);
	}
	const account = currentAccount();
	if (!account) {
		return false;
	}
	return await runIcacls(target, account);
}

/**
 * 当前账户的 `域\用户名`。
 *
 * `icacls` 要一个能解析的账户名：只给 `user`，在「域账户与本机同名账户并存」时可能指到
 * 别人身上，带上 `USERDOMAIN` 才是唯一的。两个变量都没有（极简服务环境）时放弃收紧，
 * 而不是猜一个名字写进 ACL。
 */
function currentAccount() {
	const user = process.env.USERNAME?.trim() ?? '';
	if (!user) {
		return '';
	}
	const domain = process.env.USERDOMAIN?.trim() ?? '';
	return domain ? `${domain}\\${user}` : user;
}

function runIcacls(target: string, account: string) {
	return new Promise<boolean>((resolve) => {
		let settled = false;
		const finish = (result: boolean) => {
			if (settled) {
				return;
			}
			settled = true;
			resolve(result);
		};
		let child: ReturnType<typeof spawn>;
		try {
			// `/inheritance:r` 去掉从父目录继承来的 ACE（同机其它账户的访问权几乎都来自这里），
			// `/grant:r` 只保留当前账户的完全控制。不经过 shell，路径里的空格与中文不必转义。
			child = spawn('icacls', [target, '/inheritance:r', '/grant:r', `${account}:F`], {
				windowsHide: true,
				stdio: 'ignore',
			});
		} catch {
			return finish(false);
		}
		const timer = setTimeout(() => {
			child.kill();
			finish(false);
		}, TIMEOUT_MS);
		child.once('error', () => {
			clearTimeout(timer);
			finish(false);
		});
		child.once('exit', (code) => {
			clearTimeout(timer);
			finish(code === 0);
		});
	});
}
