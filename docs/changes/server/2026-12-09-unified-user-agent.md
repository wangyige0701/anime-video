# 出网请求的 User-Agent 统一封装

## 背景

User-Agent 此前散在四处：`mikan/search.ts`（两处）与 `mikan/resolve.ts` 硬编码 `anime-video/1.0 (+local)`，Bangumi 客户端与图片下载用设置里的 `bangumi.userAgent`，而 `settings/probe.ts` 的蜜柑探测**根本没带 UA**（Node 默认不发这个头）。上游普遍按 UA 放行与限流——Bangumi 直接拒绝没有自定义 UA 的请求，蜜柑对空 UA 会返回拦截页——所以「漏一处」的表现是某个功能突然被站点拦住，排查起来毫无线索。

## 改动

### 1. 单一来源（`shared/user-agent.ts`）

```ts
export const APP_USER_AGENT = 'anime-video/1.0 (+local)';
```

`产品/版本 (+说明)` 是 RFC 9110 的 comment 语法；`1.0` 与根 `package.json` 主版本对齐，`+local` 说明是自部署实例。**默认值只在这一处定义**。

### 2. 唯一注入点（`server/src/integrations/http.ts`）

- `requestJson()` 与 `requestBinary()` 的基头都带 `'User-Agent': APP_USER_AGENT`；`requestText()` 复用二进制通道，自动继承。
- 新增 `mergeHeaders(base, extra)`：按**小写键**索引合并。HTTP 头名不区分大小写但对象键区分——调用方写 `user-agent` 而基头是 `User-Agent` 时，直接展开会发出两个同名头，Node 只留第一个，覆盖静默失效。
- 调用方要覆盖（如 Bangumi 的用户配置 UA）只需 `headers: { 'User-Agent': … }`，大小写都能生效。

### 3. 调用方清理

| 文件                                                 | 改动                                                                           |
| ---------------------------------------------------- | ------------------------------------------------------------------------------ |
| `mikan/search.ts`、`mikan/resolve.ts`                | 删掉三处硬编码 UA，走默认头                                                    |
| `settings/store.ts`                                  | `DEFAULT_SETTINGS.bangumi.userAgent` 引用 `APP_USER_AGENT`，不再是第二份字面量 |
| `web/src/components/setting/BangumiSettingsCard.vue` | 输入框 placeholder 用同一常量，hint 补「留空用内置标识」                       |
| `settings/probe.ts`                                  | 不改代码，蜜柑探测从此自动带标识                                               |

Bangumi 的 `bangumi.userAgent` 仍是**用户可配置**项：设置里填了就用填的值，清空时 `resolveBangumiConfig()` 回退到统一默认值。

## 验证

- 新增 `test/server/http-user-agent.test.ts`（5 例，回环假上游抓真实请求头）：默认带标识、`User-Agent` 覆盖、小写 `user-agent` 覆盖且不产生重复头、文本/二进制共用默认头且各自 `Accept` 不被污染、503 重试沿用同一份头。
- `test/server/bangumi-config.test.ts` 的默认 UA 断言改为引用 `APP_USER_AGENT`，不再写死字符串。
- 全量 135 文件 / 1287 例通过；`web type-check`、server `tsc`、`oxfmt --check`、`check-vue-tags` 全过。
- 真实网络未复测（本轮只改请求头，蜜柑与 Bangumi 均在上一轮验证过；UA 值与原硬编码一致，仅 Bangumi 的默认回退从 `1.0` 变为 `1.0 (+local)`）。

## 约定（已写入 `server/AGENTS.md`）

集成模块**不要**再写 `'anime-video/…'` 字面量；新增出网通道时复用 `integrations/http.ts`，新增上游需要特殊 UA 时用 `headers` 覆盖，不要复制一份常量。
