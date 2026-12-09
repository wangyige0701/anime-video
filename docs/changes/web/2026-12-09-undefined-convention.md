# undefined 写法全仓清理与自检补强

## 背景

`AGENTS.md` 早已规定：判断 `undefined` 一律走 `@wang-yige/utils` 的 `isUndefined()`；给变量、属性或返回值赋 `undefined` 必须写 `void 0`。但两类写法仍在仓库里大量存在——89 处被自检脚本直接报出，另有约 50 处是脚本模式覆盖不到的形态（冒号分支、参数位置、`undefined as`）。

自检脚本 `scripts/check-undefined.mjs` 只匹配 `===/!== undefined`、`= undefined`、`return undefined`、`=> undefined`、`?? undefined`、`|| undefined`，所以 `x ? y : undefined`、`f(undefined)`、`{ a: undefined }` 这几类一直漏检——这次一并补上模式，避免继续漏。

## 改动

### 1. 自检脚本（`scripts/check-undefined.mjs`）

新增四条模式：

| 模式                           | 覆盖                                             |
| ------------------------------ | ------------------------------------------------ |
| `? undefined`                  | 三元问号分支（`x ? undefined : y`）              |
| `: undefined`                  | 冒号分支与对象属性（负向断言排除 `?:` 可选属性） |
| `(undefined)` / `, undefined)` | 传参与数组元素                                   |
| `undefined as`                 | 类型断言前的 `undefined`                         |

另外跳过纯注释行：注释里是自然语言（「没有时返回 undefined」），不是代码。`| undefined`、`foo?:` 这类类型注解仍不在检查范围。

### 2. 代码统一（87 个文件）

| 原写法                                              | 改为                                       |
| --------------------------------------------------- | ------------------------------------------ |
| `x !== undefined` / `x === undefined`               | `!isUndefined(x)` / `isUndefined(x)`       |
| `undefined === x`（反向）                           | `isUndefined(x)`                           |
| `value === undefined \|\| value === null`           | `isUndefined(value) \|\| value === null`   |
| `return undefined` / `= undefined` / `=> undefined` | `return void 0` / `= void 0` / `=> void 0` |
| `?? undefined` / `\|\| undefined`                   | `?? void 0` / `\|\| void 0`                |
| `x ? y : undefined`、`: undefined` 属性             | `: void 0`                                 |
| `f(undefined)`、`[undefined]`                       | `f(void 0)`、`[void 0]`                    |
| `undefined as never`                                | `void 0 as never`                          |
| Vue 模板 `:transform="… : undefined"`               | `:transform="… : void 0"`                  |

每个用到 `isUndefined` 的文件补了导入：已有 `@wang-yige/utils` 导入的合并进去，没有的加到 import 区首行。

**未改动**：`typeof window === 'undefined'` 这类全局探测（判断的是全局对象是否存在，不是值判断）；测试里的 `toBeUndefined()`（vitest 的专用断言）。

## 验证

- `node scripts/check-undefined.mjs`：536 个文件通过（脚本补强后仍为 0）。
- `web type-check`、server `tsc` 通过；全量 **136 文件 / 1294 例**通过。
- `oxfmt --check`、`check-vue-tags`、`git diff --check` 全过。
- 抽查语义：`native-sqlite.ts` 的 `null`/`undefined` 混合判断、`season.ts` 的 patch 分支、Vue 模板的 `:aria-current` / `:transform`、测试里的 `void 0 as never` 均保持原行为。
