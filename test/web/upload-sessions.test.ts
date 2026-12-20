import { beforeEach, describe, expect, it } from 'vitest';
import {
	clearPendingUploads,
	findPending,
	forgetPending,
	pendingKey,
	rememberPending,
	type PendingUpload,
} from '../../web/src/utils/uploadSessions';

/**
 * 未完成上传登记表：关掉对话框再打开时靠它认出同一个文件走续传。
 *
 * 键的判断错了会把同名不同大小、或不同目标集的换源当成同一份上传，
 * 续传时直接续到错误的会话上，因此这里把键的组成和隔离性逐项钉住。
 */

function upload(overrides: Partial<PendingUpload> = {}): PendingUpload {
	return {
		uploadId: 'up-1',
		seasonId: 'season-1',
		fileName: '01.mp4',
		size: 1024,
		chunkSize: 512,
		...overrides,
	};
}

beforeEach(() => {
	clearPendingUploads();
});

describe('pendingKey', () => {
	it('同一季里同名同大小生成相同键', () => {
		expect(pendingKey('season-1', '01.mp4', 1024)).toBe(pendingKey('season-1', '01.mp4', 1024));
		expect(pendingKey('season-1', '01.mp4', 1024)).toBe(pendingKey('season-1', '01.mp4', 1024, ''));
	});

	it('同名不同大小、不同季或不同文件名都视为不同文件', () => {
		expect(pendingKey('season-1', '01.mp4', 1024)).not.toBe(pendingKey('season-1', '01.mp4', 2048));
		expect(pendingKey('season-1', '01.mp4', 1024)).not.toBe(pendingKey('season-2', '01.mp4', 1024));
		expect(pendingKey('season-1', '01.mp4', 1024)).not.toBe(pendingKey('season-1', '02.mp4', 1024));
	});

	it('换源按目标集区分，避免同一文件给两集换源时互相覆盖', () => {
		expect(pendingKey('season-1', '01.mp4', 1024, 'ep-1')).not.toBe(pendingKey('season-1', '01.mp4', 1024, 'ep-2'));
		expect(pendingKey('season-1', '01.mp4', 1024, 'ep-1')).not.toBe(pendingKey('season-1', '01.mp4', 1024));
	});
});

describe('未完成上传的登记与查找', () => {
	it('记住后可按同一组键找回原会话', () => {
		const item = upload();
		rememberPending(item);
		expect(findPending('season-1', '01.mp4', 1024)).toEqual(item);
	});

	it('没有登记或键不一致时返回 null', () => {
		expect(findPending('season-1', '01.mp4', 1024)).toBeNull();
		rememberPending(upload());
		expect(findPending('season-1', '01.mp4', 2048)).toBeNull();
		expect(findPending('season-2', '01.mp4', 1024)).toBeNull();
		expect(findPending('season-1', '01.mp4', 1024, 'ep-1')).toBeNull();
	});

	it('同一文件给不同集换源各自独立登记', () => {
		rememberPending(upload({ uploadId: 'up-ep1', replaceEpisodeId: 'ep-1' }));
		rememberPending(upload({ uploadId: 'up-ep2', replaceEpisodeId: 'ep-2' }));
		expect(findPending('season-1', '01.mp4', 1024, 'ep-1')?.uploadId).toBe('up-ep1');
		expect(findPending('season-1', '01.mp4', 1024, 'ep-2')?.uploadId).toBe('up-ep2');
		expect(findPending('season-1', '01.mp4', 1024)).toBeNull();

		forgetPending('season-1', '01.mp4', 1024, 'ep-1');
		expect(findPending('season-1', '01.mp4', 1024, 'ep-1')).toBeNull();
		expect(findPending('season-1', '01.mp4', 1024, 'ep-2')?.uploadId).toBe('up-ep2');
	});

	it('同一键重新登记时覆盖旧会话', () => {
		rememberPending(upload({ uploadId: 'up-old' }));
		rememberPending(upload({ uploadId: 'up-new' }));
		expect(findPending('season-1', '01.mp4', 1024)?.uploadId).toBe('up-new');
	});

	it('忘记不存在的键不报错，也不影响其它登记', () => {
		rememberPending(upload());
		forgetPending('season-1', 'missing.mp4', 1);
		expect(findPending('season-1', '01.mp4', 1024)?.uploadId).toBe('up-1');
	});

	it('清空登记表后所有文件都需要从头上传', () => {
		rememberPending(upload());
		rememberPending(upload({ fileName: '02.mp4', replaceEpisodeId: 'ep-1' }));
		clearPendingUploads();
		expect(findPending('season-1', '01.mp4', 1024)).toBeNull();
		expect(findPending('season-1', '02.mp4', 1024, 'ep-1')).toBeNull();
	});
});
