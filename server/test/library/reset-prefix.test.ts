import { describe, expect, it } from 'vitest';
import { resetPrefixContent } from '~server/src/library/reset-prefix';
import { makeEntityId } from '~server/data/library/ids';

const OLD = 'aaaaaaaaaaaa';
const NEW = 'bbbbbbbbbbbb';

function library() {
	return {
		version: 2,
		idPrefix: OLD,
		series: [
			{
				id: makeEntityId(OLD, ['主系列']),
				name: '主系列',
				images: [{ path: '.img/cover.png', sort: 1 }],
				// 主季可以指向合并成员的季（与 hostSeasonId 同一类外键，必须一起重算）
				mainSeasonId: makeEntityId(OLD, ['成员系列', '第一季']),
				mergedIds: [makeEntityId(OLD, ['成员系列']), makeEntityId('cccccccccccc', ['别的库'])],
				mergedSeasonOrder: [
					makeEntityId(OLD, ['成员系列', '第一季']),
					makeEntityId('cccccccccccc', ['外库', '第一季']),
				],
				mergedImageOrder: [
					`${OLD}/主系列/.img/cover.png`,
					`${OLD}/成员系列/.img/poster.png`,
					'cccccccccccc/别的库/.img/cover.png',
				],
				seasons: [
					{
						id: makeEntityId(OLD, ['主系列', '第一季']),
						path: '第一季',
						title: '第一季',
						hostSeasonId: makeEntityId(OLD, ['成员系列', '第一季']),
						episodes: [
							{ id: makeEntityId(OLD, ['主系列', '第一季', '01.mkv']), path: '01.mkv', title: '01' },
						],
					},
				],
			},
			{
				id: makeEntityId(OLD, ['成员系列']),
				name: '成员系列',
				images: [],
				mergedIds: [],
				mergedSeasonOrder: [],
				mergedImageOrder: [],
				seasons: [
					{ id: makeEntityId(OLD, ['成员系列', '第一季']), path: '第一季', title: '第一季', episodes: [] },
				],
			},
		],
	};
}

describe('reset-prefix 纯变换', () => {
	it('重算全部 id、换图序键前缀、丢弃库外引用', () => {
		const source = library();
		const result = resetPrefixContent(source, NEW);
		const main = (result.file.series as any[])[0];

		expect(result.file.idPrefix).toBe(NEW);
		expect(main.id).toBe(makeEntityId(NEW, ['主系列']));
		expect(main.seasons[0].id).toBe(makeEntityId(NEW, ['主系列', '第一季']));
		expect(main.seasons[0].episodes[0].id).toBe(makeEntityId(NEW, ['主系列', '第一季', '01.mkv']));

		// 跨库引用断开，库内引用换成新 id
		expect(main.mergedIds).toEqual([makeEntityId(NEW, ['成员系列'])]);
		expect(main.mergedSeasonOrder).toEqual([makeEntityId(NEW, ['成员系列', '第一季'])]);
		expect(main.seasons[0].hostSeasonId).toBe(makeEntityId(NEW, ['成员系列', '第一季']));
		// 主季指针同源重算：漏掉它，副本里的主季会悬空（读取层静默回落，选择等于丢了）
		expect(main.mainSeasonId).toBe(makeEntityId(NEW, ['成员系列', '第一季']));

		// 图序键：本库前缀换成新的；别的库的键随合并关系一起丢弃（成员已不在池子里）
		expect(main.mergedImageOrder).toEqual([`${NEW}/主系列/.img/cover.png`, `${NEW}/成员系列/.img/poster.png`]);
		// mergedIds 1 个库外项 + mergedSeasonOrder 1 个库外项 + 图序 1 个库外键
		expect(result.dropped).toBe(3);
		expect(result.series).toBe(2);
		expect(result.seasons).toBe(2);
		expect(result.episodes).toBe(1);

		// id 映射可用于前端重映射
		expect(result.idmap.prefix).toBe(NEW);
		expect(result.idmap.series[makeEntityId(OLD, ['主系列'])]).toBe(makeEntityId(NEW, ['主系列']));
		expect(result.idmap.seasons[makeEntityId(OLD, ['成员系列', '第一季'])]).toBe(
			makeEntityId(NEW, ['成员系列', '第一季']),
		);
		expect(result.idmap.episodes[makeEntityId(OLD, ['主系列', '第一季', '01.mkv'])]).toBe(
			makeEntityId(NEW, ['主系列', '第一季', '01.mkv']),
		);
	});

	it('不修改传入对象（dry-run 不能顺手改掉内存里的库）', () => {
		const source = library();
		const before = JSON.parse(JSON.stringify(source));
		resetPrefixContent(source, NEW);
		expect(source).toEqual(before);
	});

	it('悬空 hostSeasonId 清空并计入丢弃', () => {
		const source = library();
		(source.series[0] as any).seasons[0].hostSeasonId = 'deleted-season';
		const result = resetPrefixContent(source, NEW);
		expect((result.file.series as any[])[0].seasons[0].hostSeasonId).toBe('');
		expect(result.dropped).toBe(4);
	});

	it('悬空主季指针清空并计入丢弃，不留旧前缀的 id', () => {
		const source = library();
		(source.series[0] as any).mainSeasonId = makeEntityId(OLD, ['已删除的季']);
		const result = resetPrefixContent(source, NEW);
		const main = (result.file.series as any[])[0];
		expect(main.mainSeasonId).toBe('');
		expect(result.dropped).toBe(4);
		// 库外前缀的指针同样按「指不到」处理，不能原样留着
		(source.series[0] as any).mainSeasonId = makeEntityId('cccccccccccc', ['外库', '第一季']);
		const external = resetPrefixContent(source, NEW);
		expect((external.file.series as any[])[0].mainSeasonId).toBe('');
		expect(external.dropped).toBe(4);
	});

	it('缺少 name 的系列直接报错，不猜 id', () => {
		const source = library();
		(source.series[1] as any).name = '';
		expect(() => resetPrefixContent(source, NEW)).toThrow('name');
	});
});
