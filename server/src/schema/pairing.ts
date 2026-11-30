import { z } from 'zod';
import { PAIRING_CODE_LENGTH } from '~shared/pairing';

/** 配对接口入参：只接受固定长度的纯数字，其它形式在进控制器之前就拒掉 */
export const pairingRequestSchema = z.object({
	code: z
		.string()
		.trim()
		.regex(new RegExp(`^\\d{${PAIRING_CODE_LENGTH}}$`), `配对码必须是 ${PAIRING_CODE_LENGTH} 位数字`),
});
