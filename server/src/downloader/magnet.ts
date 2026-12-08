/**
 * 磁力链接的 infohash 提取。
 *
 * 为什么单独一份：qBittorrent 的任务标识就是 infohash，落位时还要把它写进
 * `episode.sourceId = "mikan:<infohash>"` 做溯源，两处都要解析，规则必须一致。
 *
 * 只接受 40 位十六进制（`urn:btih:` 的标准写法），不顺带支持 base32：蜜柑的磁力
 * 全是 hex，多一条隐式转换就多一个「大小写/字母表搞错」的机会，宁可当场报错。
 */
const BTIH = /^urn:btih:([0-9a-f]{40})$/i;

/** 取小写 infohash；不是合法 BT 磁力时返回 `undefined` */
export function infohashOf(magnet: string): string | undefined {
	if (!magnet.startsWith('magnet:')) {
		return undefined;
	}
	// `magnet:?xt=…` 的查询串以 `?` 开头，去掉它才能按 `&` 分段取键
	const query = magnet.slice('magnet:'.length).replace(/^\?/, '');
	// 磁力参数只按 `&` 分隔，这里不做 URL 解码：`xt` 段本身不含转义字符
	for (const part of query.split('&')) {
		const [key, value = ''] = part.split('=');
		if (key.toLowerCase() !== 'xt') {
			continue;
		}
		const matched = BTIH.exec(value);
		if (matched?.[1]) {
			return matched[1].toLowerCase();
		}
	}
	return undefined;
}
