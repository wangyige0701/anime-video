# 声明式授权装饰器 `@AdminOnly()`，并把「读接口要管理权限」从路径表迁出来

## 背景

`localOnly()` 是一张按「方法 + 路径正则」匹配的表。它有一个盲区：**只覆盖 `/data` 下的写操作**，
`GET` 默认放过。于是「读取设置」这种敏感读接口只能在表里加一条 `GET /data/settings` 特例——
这条规则和它的理由被拆到了另一个文件里，改接口时容易漏，而且新读接口不会自动受保护。

## 改法

- 新增 `server/decorators/admin-only.ts`：用库暴露的 `createMiddlewareDecorator` 造装饰器
  （与 `Validate` 同一套写法），判定复用 `requireLocalOrAdmin()`——本机（回环或本机网卡 IP）
  与**管理码配对**的设备放行，只读设备 403，反向代理开启时提示需要 admin token。
- `local-only.ts` 把判定体抽成 `requireLocalOrAdmin(ctx, next)`，`localOnly()` 只在路径命中时转调它；
  两者共用一份文案与逻辑，不会分叉。
- 装饰器挂在方法上：**请求路径长什么样都要先过它**，不依赖表里有没有写正则。

## 顺带检查的老接口

按「消费方是否只有电脑端 / 是否暴露磁盘布局」筛了一遍 `/data` 的读接口：

| 接口                              | 结论     | 理由                                                          |
| --------------------------------- | -------- | ------------------------------------------------------------- |
| `GET /data/settings`              | 加装饰器 | 回显 AI / Bangumi 配置；原来靠路径表特例，改为方法上声明      |
| `GET /data/library/roots`         | 加装饰器 | 返回**绝对路径**，消费方只有 PC 的「新建」抽屉                |
| `GET /data/library/entries`       | 加装饰器 | 返回片库目录结构，同样只有 PC 的「新建」抽屉                  |
| `GET /data/series/:id/images`     | 加装饰器 | `.img` 文件清单，消费方只有图片选择器与新建抽屉（都限电脑端） |
| `GET /data/series`、`/series/:id` | 保持开放 | 手机浏览片库的基础数据                                        |
| `GET /data/library/id-map`        | 保持开放 | 各端启动都要靠它追平换源后的集 id                             |
| `GET /data/downloads`             | 保持开放 | 只有任务标题与状态，无路径、无磁力；手机看到也无副作用        |
| `GET /data/upload/sessions/:id`   | 保持开放 | 同一设备续传要读回自己的进度                                  |
| `GET /data/events`                | 保持开放 | 系统信息与下载/同步进度，不含片库内容                         |

路径表里那条 `GET /data/settings` 特例删除，其余写操作规则原样保留（写操作仍然「默认拦」）。

## 为什么保留路径表

两条机制分工，不是二选一：

- **写操作走表**：`PUT/POST/DELETE /data/**` 一律拦。它是**失败安全的默认值**——新增写接口忘了声明
  也仍然是拦住的。改成「每个写接口都写一行装饰器」意味着 30 多个声明，漏一个就是只读设备能写。
- **读操作走装饰器**：表无法区分「这条读接口要不要管理权限」，需要权限的就在方法上声明。

## 验证

- `test/server/local-only.test.ts` 18 例：新增 `requireLocalOrAdmin` 两组（路径不在表里也拒只读设备、
  本机与管理设备放行）；「手机读设置被拒」改为走装饰器判定；
- 本机实测四条被收紧的接口仍返回 200（装饰器没有误伤本机）：`/data/settings`、
  `/data/library/roots`、`/data/library/entries?rootIndex=0`、`/data/series/:id/images`；
- `tsc -p server/tsconfig.build.json` 通过。
