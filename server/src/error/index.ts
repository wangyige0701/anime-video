import { Status } from '~shared/http-status';
import { Response } from '~server/middlewares/response';

export class ApiError extends Error {
	code: Status;
	body: any;
	contentType: string;

	constructor(code: Status, body?: any, message?: string, contentType?: string) {
		// 字符串响应体本身就是给用户看的原因，缺省拿它当 `message`，
		// 免得日志里只留下 "Server Error"（很多调用点只传了 body）
		super(message || (typeof body === 'string' ? body : 'Server Error'));
		this.code = code;
		if (body instanceof Response) {
			this.body = body.getBody();
		} else {
			this.body = body;
		}
		this.contentType = contentType || 'text/plain';
	}

	getCode() {
		return this.code;
	}

	getBody() {
		return this.body;
	}

	getContentType() {
		return this.contentType;
	}
}
