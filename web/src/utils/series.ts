import { getImageUrl } from '~shared/server-route-config';

export function getSeriesPath(...paths: string[]) {
	return paths.join('\\');
}

/**
 * 系列首图的展示地址。
 *
 * 没有图片时返回空串而不是拼一个空路径：后者会发出一次必然 404 的请求，
 * `el-image` 拿到空串才会直接显示占位。
 */
export function getSeriesCoverUrl(series: { images?: string[] }) {
	const image = series.images?.[0];
	return image ? getImageUrl(getSeriesPath(image)) : '';
}

/**
 * 合并数组并去重，保留原数组顺序。
 *
 * 服务端的类型与图片 `add` 接口是追加语义，本地乐观值必须是「原值 + 新增」而不是新增数组本身。
 */
export function mergeUnique<T>(current: T[], added: T[]) {
	const result = current.slice();
	for (const item of added) {
		if (!result.includes(item)) {
			result.push(item);
		}
	}
	return result;
}

/**
 * 取图片相对系列目录的引用（`.img/<文件名>`）。
 *
 * 服务端的图片增删与排序接口只接受系列目录内的引用（内部按 `path.join(directory, ref)` 查找），
 * 而前端持有的图片是绝对路径，直接透传会因为路径被再次拼接而查不到文件、被服务端静默过滤。
 *
 * 返回值**统一用 `/` 作分隔符**：`isImageReference()` 只认 `.img/` 前缀，且不接受反斜杠，
 * Windows 上 `path.join` 出来的 `.img\a.jpg` 会被整条丢弃——图集改了顺序、刷新后又回弹，
 * 请求本身还是 200，非常难查。
 */
export function getSeriesImageName(directory: string, image: string) {
	const base = directory.replace(/[\\/]+$/, '');
	let reference = image;
	if (base && (image === base || image.startsWith(`${base}\\`) || image.startsWith(`${base}/`))) {
		reference = image.slice(base.length).replace(/^[\\/]+/, '');
	} else {
		const index = Math.max(image.lastIndexOf('\\'), image.lastIndexOf('/'));
		reference = index === -1 ? image : image.slice(index + 1);
	}
	return reference.replace(/\\/g, '/');
}

/**
 * 引用 → 绝对路径（与 `series.images` 一致）。
 *
 * 上传接口返回的是引用（`.img/upload-<hash>.jpg`），详情页与图集面板都用绝对路径，
 * 挂进本地顺序前必须转一次。
 */
export function imageRefToPath(directory: string, reference: string) {
	return getSeriesPath(directory, ...reference.split('/'));
}
