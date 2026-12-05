# 合并系列同步后立即刷新成员数据

## 现象

系列合并了子系列后，用 Bangumi 同步写入季 / 集标题，主系列的标题与顺序马上更新，但来自被合并系列的季与集仍显示旧标题，必须刷新整页重新请求才正确。

## 根因

`BangumiSync.vue` 写入成功后只做了 `refreshSeries(主系列)` → `emit('applied')`，详情页 `handleApplied()` 接着调 `loadMembers(next)` 重新拼接成员的季。

而 `loadMembers()` 内部通过 `Series.getSeriesDetail(memberId)` 取成员——这个方法优先读实例缓存。成员在进详情页时已经由全量初始化装进缓存，`refreshSeries(主系列)` 只清理主系列自己的 Season / Episode 缓存，成员的缓存仍是同步前的旧实例，于是拿到旧标题。

## 改法

`views/[seriesId]/[name].vue` 的 `handleApplied()`：在重新拼接之前先把每个 `mergedIds` 成员刷新一遍。

```ts
async function handleApplied(next: Series) {
	series.value = next;
	const memberIds = next.mergedIds ?? [];
	await Promise.all(
		memberIds.map((id) =>
			useVideoStore()
				.refreshSeries(id)
				.catch(() => null),
		),
	);
	await loadMembers(next);
}
```

- 成员刷新失败不阻断主系列：悬空引用会被下次扫描清理，不该让一个坏成员卡住整页；
- 用 `refreshSeries()` 而不是清缓存：它会重新请求该系列并重建 Season / Episode 实例，同时把新实例写回 `Series.cache`，成员在首页/收藏页的引用也不会断。

## 未验证

本机预览库没有配置 Bangumi 与模型，无法端到端走完「匹配 → 预览 → 写入」；这里验证到的是编译与类型检查，以及缓存链路本身（`getSeriesDetail` 优先读缓存、`refreshSeries` 会清理并重建）。

真实环境复现路径：合并 A + B → 同步 Bangumi 并把 B 的季标题改掉 → 确认写入后 B 的季标题立刻更新，无需刷新页面。
