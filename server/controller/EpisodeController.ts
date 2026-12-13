import type Koa from 'koa';
import { Context, Controller, HttpMethod, Inject, Singleton } from 'koa-use-decorator-router';
import type { EpisodeKind } from '~shared/episode-kind';
import { ServerRoot } from '~shared/server-route-config';
import { Series } from '~server/data/series';
import { Validate } from '~server/decorators/validate';
import {
	episodeKindSchema,
	episodeNumberSchema,
	episodeReplaceLocalSchema,
	episodeSortSchema,
	episodeTitleSchema,
} from '~server/src/schema/episode-fields';
import { replaceEpisodeFromSeasonFile } from '~server/src/upload/replace';

@Singleton()
@Controller(ServerRoot.DATA)
export class EpisodeController {
	@HttpMethod.Get('/episodes/:seasonId')
	public async getEpisodesBySeasonId(@Context() ctx: Koa.Context, @Inject('seasonId') seasonId: string) {
		const seasons = await Series.getSeasonById(seasonId);
		const episodes = await Promise.all((await seasons.episodes).map((episode) => episode.getValue()));
		return ctx.Success(episodes);
	}

	@HttpMethod.Get('/episode/:episodeId')
	public async getEpisodeById(@Context() ctx: Koa.Context, @Inject('episodeId') episodeId: string) {
		const episode = await Series.getEpisodeById(episodeId);
		// `getValue()` 是异步的：不 await 会把 Promise 交给 Success，序列化成 `{}`
		return ctx.Success(await episode.getValue());
	}

	@HttpMethod.Put('/episode/:episodeId/sort')
	@Validate(() => episodeSortSchema)
	public async updateEpisodeSort(@Context() ctx: Koa.Context, @Inject('episodeId') episodeId: string) {
		const { sort } = ctx.request.body as { sort: number };
		const episode = await Series.getEpisodeById(episodeId);
		await episode.updateSort(sort);
		await episode.waitDataSave();
		ctx.log.info({ event: 'episode.sort.updated', episodeId, sort }, 'Episode sort updated');
		return ctx.Success();
	}

	@HttpMethod.Put('/episode/:episodeId/number')
	@Validate(() => episodeNumberSchema)
	public async updateEpisodeNumber(@Context() ctx: Koa.Context, @Inject('episodeId') episodeId: string) {
		const { episodeNumber } = ctx.request.body as { episodeNumber: number | null };
		const episode = await Series.getEpisodeById(episodeId);
		const season = episode.getSeason();
		const ordered = await season.updateEpisodeNumbers(new Map([[episodeId, episodeNumber]]));
		await episode.waitDataSave();
		ctx.log.info({ event: 'episode.number.updated', episodeId, episodeNumber }, 'Episode number updated');
		return ctx.Success(await Promise.all(ordered.map((item) => item.getValue())));
	}

	@HttpMethod.Put('/episode/:episodeId/title')
	@Validate(() => episodeTitleSchema)
	public async updateEpisodeTitle(@Context() ctx: Koa.Context, @Inject('episodeId') episodeId: string) {
		const { title } = ctx.request.body as { title: string };
		const episode = await Series.getEpisodeById(episodeId);
		await episode.updateTitle(title);
		await episode.waitDataSave();
		ctx.log.info({ event: 'episode.title.updated', episodeId, title }, 'Episode title updated');
		// 空标题会被数据层还原为默认标题，返回实际标题供前端同步。
		return ctx.Success(await episode.title);
	}

	/**
	 * 用季目录里已有的文件换源。
	 *
	 * 外部下载器（迅雷等）不进任务表，用户把下好的文件放进季目录后只会「多出一集」；
	 * 这个入口把那文件指定成这一集的新片源：旧文件进回收站、id 迁移、标题/排序/类型保留。
	 */
	@HttpMethod.Post('/season/:seasonId/episodes/:episodeId/replace-local')
	@Validate(() => episodeReplaceLocalSchema)
	public async replaceEpisodeLocal(
		@Context() ctx: Koa.Context,
		@Inject('seasonId') seasonId: string,
		@Inject('episodeId') episodeId: string,
	) {
		const { name } = ctx.request.body as { name: string };
		const result = await replaceEpisodeFromSeasonFile({ seasonId, episodeId, fileName: name }, (message) =>
			ctx.log.warn({ event: 'episode.replace.partial', message }, 'Season file replacement partially failed'),
		);
		ctx.log.info(
			{
				event: 'episode.replaced.local',
				seasonId,
				oldEpisodeId: result.replace?.oldEpisodeId,
				episodeId: result.replace?.episode.id,
				fileName: result.fileName,
			},
			'Episode source replaced from season file',
		);
		return ctx.Success(result);
	}

	@HttpMethod.Put('/episode/:episodeId/kind')
	@Validate(() => episodeKindSchema)
	public async updateEpisodeKind(@Context() ctx: Koa.Context, @Inject('episodeId') episodeId: string) {
		const { kind } = ctx.request.body as { kind: EpisodeKind };
		const episode = await Series.getEpisodeById(episodeId);
		await episode.updateKind(kind);
		await episode.waitDataSave();
		ctx.log.info({ event: 'episode.kind.updated', episodeId, kind }, 'Episode kind updated');
		return ctx.Success(await episode.kind);
	}
}
