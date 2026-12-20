import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 首页拖拽合并的 DOM 契约守卫。
 *
 * `IndexList` 通过 `closest('[data-series-id]')` 找拖拽源与落点，`useSeriesDrag` 依赖
 * `[data-drag-visual]` 取海报尺寸与回位终点。`EntryCard` 本身不知道系列 id，必须由
 * `SeriesCard` 把 `data-series-id` 透传到卡片根节点——2026-12-07 抽取 `EntryCard` 时漏过
 * 这个属性，拖拽整整失效两周且没有单测能发现。
 */
const read = (path: string) => readFileSync(new URL(`../../web/src/${path}`, import.meta.url), 'utf8');

describe('首页系列卡拖拽契约', () => {
	it('SeriesCard 把系列 id 挂到 EntryCard 根节点', () => {
		const source = read('components/index/SeriesCard.vue');
		expect(source).toMatch(/<EntryCard[\s\S]*?:data-series-id="props\.series\.id"[\s\S]*?>/);
	});

	it('IndexList 在容器上监听 pointerdown 并按 data-series-id 命中卡片', () => {
		const source = read('components/index/IndexList.vue');
		expect(source).toContain('@pointerdown="onPointerDown"');
		expect(source).toContain("closest<HTMLElement>('[data-series-id]')");
	});

	it('EntryCard 根节点提供拖拽落点与海报测量锚点', () => {
		const source = read('components/index/EntryCard.vue');
		expect(source).toMatch(/<div class="entry-card"/);
		expect(source).toContain('data-drag-visual');
	});

	it('季卡整卡标记 data-no-drag，不参与合并拖拽', () => {
		const source = read('components/index/SeasonCard.vue');
		expect(source).toMatch(/<EntryCard[\s\S]*?\bdata-no-drag\b/);
	});

	it('目标主图尚未就绪时拖入反馈仍可见', () => {
		const source = read('components/index/SeriesCard.vue');
		expect(source).toMatch(/\.series-card\.drop-target \.stack\s*\{[^}]*opacity:\s*1/);
	});
});
