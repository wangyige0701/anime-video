import { z } from 'zod';
import { PAIRING_CODE_LENGTH } from '~shared/pairing';

/**
 * 配对接口入参：配对码只接受固定长度的纯数字，其它形式在进控制器之前就拒掉。
 *
 * `name` / `platform` 是客户端可选自报的设备信息（机型、系统 / 浏览器），只用于设置页
 * 显示「这台是谁」，不参与任何判定。这里放宽到 120 字符、交给存储层按 40 / 48 截断：
 * 超长直接 400 会让一个只想报机型的客户端配不上对，没必要为此失败。
 */
export const pairingRequestSchema = z.object({
	code: z
		.string()
		.trim()
		.regex(new RegExp(`^\\d{${PAIRING_CODE_LENGTH}}$`), `配对码必须是 ${PAIRING_CODE_LENGTH} 位数字`),
	name: z.string().max(120).optional(),
	platform: z.string().max(120).optional(),
});

/** 撤销单台设备时的路径参数：16 位十六进制，与存储层生成的设备 id 规则一致 */
export const PAIRING_DEVICE_ID_PATTERN = /^[0-9a-f]{16}$/;
