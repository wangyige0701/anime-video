import path from 'node:path';
import { getDataDirectory } from '~server/src/utils/user-data-dir';

/**
 * 证书目录。
 *
 * 与 `settings.json` 同属数据目录，因此开发态落在仓库的 `server/certs/`、安装版落在
 * `%LOCALAPPDATA%\Anime Video\certs\`，两者互不覆盖；测试用 `ANIME_VIDEO_DATA_DIR` 隔离。
 */
export function getCertificateDirectory() {
	return path.join(getDataDirectory(), 'certs');
}

export function getCertificateFiles() {
	const directory = getCertificateDirectory();
	return {
		caCertificate: path.join(directory, 'ca.crt'),
		caPrivateKey: path.join(directory, 'ca.key'),
		serverCertificate: path.join(directory, 'server.crt'),
		serverPrivateKey: path.join(directory, 'server.key'),
	};
}
