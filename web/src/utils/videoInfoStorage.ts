import { isUndefined } from '@wang-yige/utils';
import { getStorageDatabase, STORAGE_TABLE, type StorageRow } from '@/storage';

interface SettingRow extends StorageRow {
	value: unknown;
}

interface SeriesStateRow extends StorageRow {
	seriesId: string;
	lastSeasonId?: string;
	lastEpisodeId?: string;
}

interface SeasonStateRow extends StorageRow {
	seriesId: string;
	seasonId: string;
	subtitleTrack?: number;
}

interface EpisodeStateRow extends StorageRow {
	seriesId: string;
	seasonId: string;
	episodeId: string;
	currentTime?: number;
}

/**
 * 播放数据的领域存储。
 *
 * 底层是 `@/storage` 的表结构：settings / series_state / season_state /
 * episode_state，读写都通过异步引擎（IndexedDB，失败回退 localStorage）。
 * 本类只负责把 `seriesId -> seasonId -> episodeId` 映射成表主键与字段，
 * 不持有嵌套树、过期时间或持久化信封。
 */
export class VideoInfoStorage {
	public static readonly CURRENT_TIME_FIELD = 'currentTime';

	/** 读取设置表；键不存在、引擎不可用时返回默认值 */
	public static async get<T>(key: string, defaultValue?: T): Promise<T> {
		const table = await settingsTable();
		const row = await table.get(key);
		return (row?.value as T) ?? (defaultValue as T);
	}

	/**
	 * 写入设置表。
	 *
	 * settings 表是 persistent 的，不参与 localStorage 容量淘汰，
	 * 因此写入不需要额外的持久化标记。
	 */
	public static async set<T>(key: string, value: T): Promise<void> {
		const table = await settingsTable();
		await table.set({ key, value });
	}

	public static async delete(key: string): Promise<void> {
		const table = await settingsTable();
		await table.delete(key);
	}

	public static create(seriesId: string, seasonId: string, episodeId: string) {
		return new VideoInfoStorage(seriesId, seasonId, episodeId);
	}

	constructor(
		private seriesId: string,
		private seasonId: string,
		private episodeId: string,
	) {}

	public async getSeries<T = unknown>(key: string): Promise<T | undefined> {
		if (!this.seriesId) {
			return;
		}
		const row = await (await seriesTable()).get(this.seriesId);
		return row?.[key] as T | undefined;
	}

	public async setSeries(key: string, value: unknown): Promise<boolean> {
		return await this.setSeriesFields({ [key]: value });
	}

	/**
	 * 一次写入多个 series 字段。
	 *
	 * 两次 `setSeries()` 并发时各自读到同一份旧行，后写会覆盖先写；最近观看的
	 * 季与集需要同时更新，因此合并成一次读改写。
	 */
	public async setSeriesFields(fields: Record<string, unknown>): Promise<boolean> {
		if (!this.seriesId) {
			return false;
		}
		const table = await seriesTable();
		const current = await table.get(this.seriesId);
		return await table.set({
			...current,
			key: this.seriesId,
			seriesId: this.seriesId,
			...fields,
		} as SeriesStateRow);
	}

	public async getSeason<T = unknown>(key: string): Promise<T | undefined> {
		if (!this.seriesId || !this.seasonId) {
			return;
		}
		const row = await (await seasonTable()).get(this.seasonKey());
		return row?.[key] as T | undefined;
	}

	public async setSeason(key: string, value: unknown): Promise<boolean> {
		if (!this.seriesId || !this.seasonId) {
			return false;
		}
		const table = await seasonTable();
		const keyValue = this.seasonKey();
		const current = await table.get(keyValue);
		return await table.set({
			...current,
			key: keyValue,
			seriesId: this.seriesId,
			seasonId: this.seasonId,
			[key]: value,
		} as SeasonStateRow);
	}

	public async getEpisode<T = unknown>(key: string): Promise<T | undefined> {
		if (!this.seriesId || !this.seasonId || !this.episodeId) {
			return;
		}
		const row = await (await episodeTable()).get(this.episodeKey());
		return row?.[key] as T | undefined;
	}

	public async setEpisode(key: string, value: unknown): Promise<boolean> {
		if (!this.seriesId || !this.seasonId || !this.episodeId) {
			return false;
		}
		const table = await episodeTable();
		const keyValue = this.episodeKey();
		const current = await table.get(keyValue);
		return await table.set({
			...current,
			key: keyValue,
			seriesId: this.seriesId,
			seasonId: this.seasonId,
			episodeId: this.episodeId,
			[key]: value,
		} as EpisodeStateRow);
	}

	public async deleteSeries(key: string): Promise<boolean> {
		if (!this.seriesId) {
			return false;
		}
		const table = await seriesTable();
		const row = await table.get(this.seriesId);
		if (!row || !(key in row)) {
			return false;
		}
		const next = { ...row };
		delete next[key];
		if (!next.lastSeasonId && !next.lastEpisodeId) {
			return await table.delete(this.seriesId);
		}
		return await table.set(next);
	}

	public async deleteSeason(key: string): Promise<boolean> {
		if (!this.seriesId || !this.seasonId) {
			return false;
		}
		const table = await seasonTable();
		const keyValue = this.seasonKey();
		const row = await table.get(keyValue);
		if (!row || !(key in row)) {
			return false;
		}
		const next = { ...row };
		delete next[key];
		if (isUndefined(next.subtitleTrack)) {
			return await table.delete(keyValue);
		}
		return await table.set(next);
	}

	public async deleteEpisode(key: string): Promise<boolean> {
		if (!this.seriesId || !this.seasonId || !this.episodeId) {
			return false;
		}
		const table = await episodeTable();
		const keyValue = this.episodeKey();
		const row = await table.get(keyValue);
		if (!row || !(key in row)) {
			return false;
		}
		const next = { ...row };
		delete next[key];
		if (isUndefined(next.currentTime)) {
			return await table.delete(keyValue);
		}
		return await table.set(next);
	}

	private seasonKey() {
		return `${this.seriesId}:${this.seasonId}`;
	}

	private episodeKey() {
		return `${this.seriesId}:${this.seasonId}:${this.episodeId}`;
	}
}

async function settingsTable() {
	return (await getStorageDatabase()).table<SettingRow>(STORAGE_TABLE.settings);
}

async function seriesTable() {
	return (await getStorageDatabase()).table<SeriesStateRow>(STORAGE_TABLE.series);
}

async function seasonTable() {
	return (await getStorageDatabase()).table<SeasonStateRow>(STORAGE_TABLE.season);
}

async function episodeTable() {
	return (await getStorageDatabase()).table<EpisodeStateRow>(STORAGE_TABLE.episode);
}
