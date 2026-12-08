# 二次编辑时成员季已保存的资料又变回「待更新」

## 现象

同步 Bangumi 走完一次、资料已写入，再次打开同步对话框进到第 2 步「确认资料」，被合并的成员季又整片显示成待写入：

- 「季简介 / 上线时间 / 类型 / 状态」显示「未设置 → 待修改」；
- 「独立展示」显示「同步后作为独立条目展示 · 将独立成卡」，即使这一季早已是独立卡。

点应用会把同一批值再写一遍。

## 根因

`BangumiSync.vue` 的 `loadMembers()` 在给成员季准备快照时**手工挑字段**，只给了三项：

```ts
seasons: list.flatMap((member) =>
	[...member.seasons].map((season) => ({
		id: season.id,
		images: [...season.images],
		episodes: [...],
	})),
),
```

`buildCurrentSnapshot()` 对缺字段按空值处理（`?? ''` / `?? 0` / `?? []` / `?? false`），于是成员季的简介、日期、类型、状态、归属全成了空值：

- `diffPreview()` 把所有资料字段判成「有变化」→ 界面显示「待更新」；
- `createSelection()` 据此默认勾选 → 二次提交重复写入；
- `entry: !!local?.asEntry` 变 false → 明明已独立的季显示「将独立成卡」。

盘上数据是好的（`/data/season/<id>` 的 title / description / date / types / status / asEntry 都在），所以这不是写入丢数据，而是**快照与真实数据不一致**。

主系列的季不受影响：它来自详情页的完整系列对象。

## 修法

不再手工挑字段，整对象传给快照：

```ts
// 整对象直接传，不要手工挑字段：快照要读的字段少挑一个，
// 那一项就永远判成「有变化」，二次打开时已保存的值会又显示成「待更新」。
seasons: list.flatMap((member) => [...member.seasons]),
```

`Season` 实例的 `id / title / description / date / types / status / asEntry / subjectIds / images / episodes` 都符合 `BangumiSnapshotSource` 的结构；`buildCurrentSnapshot()` 只读这些字段，多余属性不会进快照。

## 验证

真实库（`9bb0636028f778d203804bea6f12661d` + 成员 `359631cfe631da21ccc3e07125ca3a93`）走完 match → preview，第 2 步：

- 成员季分组统计从「与当前一致」，六行全部为「保持当前」/「保持当前值」；
- 修复前同一位置是「未设置 → 待修改」。

`buildCurrentSnapshot` 的字段映射已有用例（`test/web/bangumi-sync.test.ts`「季资料与归属一并进快照」），本次修的是调用方裁剪，故在 `web/AGENTS.md` 与 `docs/modules/web/bangumi-sync.md` 记了约定：**季对象整对象传，不要手工挑字段**。

## 与「按季视图仍整卡展示」的关系

首页按季视图只拆「独立展示（`asEntry`）」的季；非独立季由系列卡承接（设计见 `docs/modules/web/index-filter.md`）。上次同步因为图片引用报错整次被拒，`asEntry` 没写进去，所以首页仍是系列卡。这次快照修好后再次同步即可写入；写完实测该系列在按季视图下是两张季卡（`/season/dea5…` 与 `/season/d9a7…`），均无合并角标。
