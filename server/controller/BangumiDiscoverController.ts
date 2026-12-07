import type Koa from 'koa';
import { Context, Controller, HttpMethod, Singleton } from 'koa-use-decorator-router';
import { ServerRoot } from '~shared/server-route-config';
import { Validate } from '~server/decorators/validate';
import { bangumiDiscoverSearchSchema, bangumiDiscoverSubjectsSchema } from '~server/src/schema/bangumi-discover';
import { readSubjectDetails, searchCandidates } from '~server/src/integrations/bangumi/discover';
import { rateLimiter } from '~server/src/security/rate-limit';
import type { BangumiSearchSort } from '~server/src/integrations/bangumi/client';

/**
 * 创建系列 / 新建季的数据来源。
 *
 * 两个端点都只读：不写库、不建目录、不触发扫描，因此可以放心让抽屉反复查询。
 * 与 `BangumiController` 分开是因为「作用域」不同——那边以某个已存在的系列为中心，
 * 这边是用户输入；混在一个控制器里会让两套入参互相借字段。
 *
 * 继承 `/data` 的 `localOnly`：本机或 admin 配对设备可用，只读设备不可用
 * （与其它 Bangumi 接口一致）。
 */
@Singleton()
@Controller(ServerRoot.DATA)
export class BangumiDiscoverController {
	/**
	 * 候选检索：关键词、季度新番，或两者叠加。
	 *
	 * 一次最多翻 5 页（50 条），起点由 `offset` 给（「加载更多」）。失败语义词与同步一致：上游不可达 502/504、
	 * 未配置 503，由 `client.ts` 统一抛，不在这里另写文案。
	 */
	@HttpMethod.Post('/bangumi/search')
	@Validate(() => bangumiDiscoverSearchSchema)
	public async search(@Context() ctx: Koa.Context) {
		const body = ctx.request.body as {
			keyword?: string;
			airDate?: { from: string; to: string };
			sort?: BangumiSearchSort;
			searchPages?: number;
			offset?: number;
		};
		// 检索是外部请求、单次可能翻 5 页：单独计数（抽屉首屏就会发一次，翻页还要再发），
		// 上限比创建动作宽，但脚本反复刷仍然会停。
		rateLimiter.consume('bangumiSearch');
		// 返回 `{ candidates, hasMore, nextOffset }`：抽屉靠 `hasMore` 决定要不要显示「加载更多」，
		// 靠 `nextOffset` 接着翻——不用「页号 × 页大小」，去重会让两者脱钩
		return ctx.Success(await searchCandidates(body));
	}

	/** 条目详情：确认页要展示的简介、封面各尺寸与标签 */
	@HttpMethod.Post('/bangumi/subjects')
	@Validate(() => bangumiDiscoverSubjectsSchema)
	public async subjects(@Context() ctx: Koa.Context) {
		const { subjectIds } = ctx.request.body as { subjectIds: number[] };
		return ctx.Success(await readSubjectDetails(subjectIds));
	}
}
