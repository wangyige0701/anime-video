import { describe, expect, it } from 'vitest';
import { limitPromptCandidates } from '~server/src/integrations/bangumi/sync';
import type { MatchCandidate } from '~server/src/integrations/bangumi/prompts';

/**
 * 送进模型的候选体积。
 *
 * 多关键词是**并集**：三个关键词各取回一页就是三倍候选，而模型要挑的还是同一批季。
 * 这里钉住两条口径——单关键词一条不裁（token 与加多关键词之前一致），
 * 多关键词压回「单关键词预算」，重复 id 一律只留一条。
 */

function candidate(id: number, name: string, nameCn = ''): MatchCandidate {
	return { id, name, nameCn, date: '2021-01-01', eps: 12 };
}

describe('limitPromptCandidates', () => {
	it('单关键词一页不裁：10 条原样送出', () => {
		const list = Array.from({ length: 10 }, (_, index) => candidate(index + 1, `同名作品 ${index}`));
		const result = limitPromptCandidates(list, ['同名作品'], 1);
		expect(result.candidates).toHaveLength(10);
		expect(result.dropped).toBe(0);
	});

	it('页数放大预算：3 页时 30 条也全留', () => {
		const list = Array.from({ length: 30 }, (_, index) => candidate(index + 1, `作品 ${index}`));
		const result = limitPromptCandidates(list, ['作品'], 3);
		expect(result.candidates).toHaveLength(30);
		expect(result.dropped).toBe(0);
	});

	it('多关键词按 id 去重：重复命中只送一条', () => {
		const duplicated = [candidate(7, '微速前进'), candidate(7, '微速前进'), candidate(8, '微速前行！')];
		const result = limitPromptCandidates(duplicated, ['微速前进', '微速前行！'], 1);
		expect(result.candidates.map((item) => item.id)).toEqual([7, 8]);
		expect(result.dropped).toBe(0);
	});

	it('超出预算时压回单关键词体积，保标题相关的、裁长尾', () => {
		// 3 个关键词 × 一页 = 30 条并集，预算仍是 10
		const list = [
			...Array.from({ length: 18 }, (_, index) => candidate(100 + index, `无关条目 ${index}`)),
			candidate(1, '微速前进'),
			candidate(2, '微速前进 第二季'),
			candidate(3, '微速前行！'),
			...Array.from({ length: 9 }, (_, index) => candidate(200 + index, `另一部作品 ${index}`)),
		];
		const result = limitPromptCandidates(list, ['微速前进', '微速前行！', '自定义别名'], 1);
		expect(result.candidates).toHaveLength(10);
		expect(result.dropped).toBe(20);
		const ids = result.candidates.map((item) => item.id);
		// 标题命中关键词的三条必须留下
		expect(ids).toContain(1);
		expect(ids).toContain(2);
		expect(ids).toContain(3);
		// 同分时保持原有顺序（日期序、id 序），不因排序抖动
		const tail = ids.filter((id) => id >= 100);
		expect(tail).toEqual([...tail].sort((left, right) => left - right));
	});

	it('全量相等时按原顺序返回，不重排', () => {
		const list = [candidate(3, '甲'), candidate(1, '乙'), candidate(2, '丙')];
		const result = limitPromptCandidates(list, ['甲'], 1);
		expect(result.candidates.map((item) => item.id)).toEqual([3, 1, 2]);
	});
});
