import type Koa from 'koa';
import { Context, Controller, HttpMethod, Singleton } from 'koa-use-decorator-router';
import { ServerRoot } from '~shared/server-route-config';
import { Common } from '~server/data/common';
import { NotFoundError } from '~server/src/error/notFound';
import { readIdMap } from '~server/src/library/id-map';

/**
 * 库迁移产物的只读出口。
 *
 * `.data` 对 HTTP 一律不可读写，唯一例外是 id 映射：它是哈希表，不含路径与文件名，
 * 泄漏无风险，而前端要用它把旧历史/收藏/进度接到新 id 上。**不要**在这里加"读库文件"
 * 或"写备份"之类的接口——那类能力只能落在 CLI。
 */
@Singleton()
@Controller(ServerRoot.DATA)
export class LibraryController {
	@HttpMethod.Get('/library/id-map')
	public async getIdMap(@Context() ctx: Koa.Context) {
		const map = await readIdMap(await Common.getDirectories());
		if (!map) {
			throw new NotFoundError('No Id Map', '尚未生成 id 映射：旧库由一次性迁移脚本产出 idmap.json', 'text/plain');
		}
		return ctx.Success(map);
	}
}
