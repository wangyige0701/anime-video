/**
 * 出网请求的内置 User-Agent。
 *
 * `产品/版本 (+说明)` 是 RFC 9110 的 comment 语法：`anime-video` 是产品名，`1.0` 与
 * 根 `package.json` 的主版本对齐，`+local` 说明这是自部署在本机的私有实例。
 *
 * 上游普遍按 UA 做限流、统计与放行判断（Bangumi 直接拒绝没有自定义 UA 的请求，
 * 蜜柑对空 UA 也可能返回拦截页），所以**默认值只在这一个文件里定义**，
 * 由 `integrations/http.ts` 统一注入；集成模块不要各自再写字面量。
 */
export const APP_USER_AGENT = 'anime-video/1.0 (+local)';
