/** 详情页的系列领域对象（`Series`）：同步入口等需要 seriesId、季列表的地方注入它 */
export const DETAIL_SERIES_DATA = Symbol('detailSeriesData');

/**
 * 详情页资料区（标题以外的元数据与简介）的读写表面（`EditableProfile`）。
 *
 * 与 `DETAIL_SERIES_DATA` 分开是必须的：系列详情页的资料可能来自主季（写主季），
 * 也可能来自系列自身（还没绑主季），而 `BangumiSync` 这类组件要的是真正的 `Series` 实例。
 * 两者共用一个 symbol 会让「给元数据控件单元数据、给同步组件系列对象」变成不可能。
 */
export const DETAIL_PROFILE = Symbol('detailProfile');

/** 播放器选集列表的播放顺序，由详情页组装后 provide，播放器组件不依赖详情页的领域对象 */
export const PLAYER_PLAYLIST = Symbol('playerPlaylist');
