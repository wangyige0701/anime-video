# 抽离异步本地存储入口

- 日期：2026-11-30
- 模块：web
- 类型：重构
- 涉及模块：web

## 背景

`VideoInfoStorage` 直接调用 `localStorage` 读写，键值序列化、异常吞掉和「后续换 IndexedDB」都散在一个领域类里。播放器、首页筛选、设置等多个模块都依赖它，但底层实现没有单独边界；后续桌面端、安卓壳如果要接原生存储，只能逐个调用点改。

## 目标与取舍

- 定义应用级异步键值接口 `AppStorage`（`get` / `set` / `remove`），业务只依赖接口。
- 当前实现 `createLocalStorageStorage()`，保持原有 JSON 落盘格式，已有数据无需迁移。
- 统一入口 `appStorage` 只做转发，提供 `setStorageDriver()` 供后续切换 IndexedDB / 原生桥；驱动必须在应用挂载前替换。
- 没有把 `VideoInfoStorage` 的分层结构（series/season/episode、30 天过期、100ms 合并写入）上移到通用存储：这些是播放数据语义，换到 IndexedDB 仍然成立，不应污染通用 KV。

主题存储是唯一例外：它必须在首帧同步读取，继续使用 `utils/themeStorage.ts` 的同步 `localStorage`，不接入异步入口。

## 涉及文件

| 文件                                  | 改动                                      | 原因                                     |
| ------------------------------------- | ----------------------------------------- | ---------------------------------------- |
| `web/src/storage/types.ts`            | 新增 `AppStorage` 接口与异常约定          | 统一入口契约                             |
| `web/src/storage/local-storage.ts`    | 新增 localStorage 驱动                    | 当前端实现，兼容旧 JSON 数据             |
| `web/src/storage/index.ts`            | 新增 `appStorage` 与 `setStorageDriver()` | 业务只依赖统一入口                       |
| `web/src/utils/videoInfoStorage.ts`   | 顶层读写改为经过 `appStorage`             | 去掉对 `localStorage` 的直接依赖         |
| `test/web/app-storage.test.ts`        | 6 条驱动与入口测试                        | 覆盖损坏数据、写入失败、无存储、驱动切换 |
| `test/web/video-info-storage.test.ts` | 3 条持久化测试                            | 验证分层数据经入口落盘与过期规则         |
| `web/AGENTS.md`                       | 新增「本地存储入口」                      | 明确后续实现替换方式与主题例外           |

## 实现要点

- `localStorage` 访问放在函数内惰性获取：隐私模式下访问属性本身可能抛错，也不能在模块初始化时缓存。
- 驱动吞掉所有底层异常；读取失败按「无记录」返回，写入失败不影响内存态，调用方继续使用默认值。
- `VideoInfoStorage.set()` 仍保留 100ms 合并窗口与 Promise 等待语义；写入驱动的完成回调统一 resolve 队列，避免异步实现让读取一直挂起。
- 过期字段仍由 `VideoInfoStorage` 删除，删除同样经过 `appStorage.remove()`。
- 值序列化为 `undefined` 时（函数/`undefined`）删除键，避免写入字符串 `"undefined"` 污染读取。

## 行为变化与兼容性

- 落盘格式不变：仍是 `{ v, t, __persist }` 的 JSON，旧数据可直接读取。
- 读取/写入仍是异步；`VideoInfoStorage` 的调用方无需改动。
- 没有 IndexedDB 实现；后续只需新增驱动并在挂载前调用 `setStorageDriver()`，业务代码不变。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm exec vitest run test/web/app-storage.test.ts test/web/video-info-storage.test.ts`：9 条用例全部通过。
- 手工验证项：修改音量/连播/字幕后刷新页面仍保留；播放进度退出详情再进入能恢复；首页筛选状态不丢失。未启动本地服务。

## 关联文档

- `web/AGENTS.md`「本地存储入口」
