# 零引用清理：删除前要求 `.img` 是真实目录，挡住链接目录

- 日期：2026-12-12
- 模块：server
- 类型：修复

## 背景

原实现的「只删 `.img` 直接子文件」只做了两步：`isImageReference()` 校验名字，以及
`path.resolve(系列目录 + name)` 与 `系列目录/.img` 的字符串前缀比对。这两步挡得住
`../` 与绝对路径，但挡不住 **`.img` 自己是一个链接**：

- `getImageLibrary()` 用 `readdir` 枚举目录，跟着链接走；
- 如果 `.img` 是指向另一个系列（同步工具误建、用户手工换过目录）或库外目录的
  Junction / 符号链接，列出来的就是**别人的**文件；
- 拼出来的路径仍然以「本系列目录/.img」开头，前缀比对通过 → 会把别人还在引用的图删掉。

写入路径早就考虑过这件事：`writeImageFile()` 调用 `assertWritableDirectory()` 按 realpath
白名单复核。删除路径没有对应的复核，是上一轮清理功能留下的口子。

## 目标与取舍

删除前用 `fs.lstat()` 判一次 `.img`：必须是目录且不是链接，否则这个系列的提交项全部跳过，
原因写进 `failed`。

- 选 `lstat` 而不是 `realpath` 比对：只需回答「`.img` 本身是不是链接」，不依赖系列目录的
  祖先是否被映射（`subst`、库根 Junction 都可能让 realpath 与字面路径不同，会误伤）。
- 不在扫描阶段隐藏这些文件：它们确实存在于这个系列的 `.img` 视图里，图片选择器也能看到并
  绑定；扫描照常列出，删除时明确告知「图片目录不是真实目录（可能是链接），已跳过」，比
  静默消失更容易排查。
- 链接里的文件仍可读（图片流、选择器、绑定都照旧），只是不能据此算成「本系列可删的文件」。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server/src/library/image-prune.ts` | 新增 `hasRealImageDirectory()`；`runPrune()` 每个系列判一次，链接目录全部跳过 | 删除边界 |
| `test/server/image-prune.test.ts` | 3 例：真实目录通过、缺失/普通文件不通过、Junction 不通过 | 锁住判定；无权限建链接的环境自动跳过 |
| `docs/modules/server/image-prune.md` | 「三条安全边界」改为四条，补链接复核 | 当前结论 |
| `docs/modules/README.md` | 摘要里的边界数量同步 | 索引一致 |

## 实现要点

- `hasRealImageDirectory()` 用 `fs.lstat(path.join(directory, '.img'))`，返回
  `isDirectory() && !isSymbolicLink()`；`.img` 不存在返回 `false`，但调用方在此之前已经
  用 `byName` 判过「文件已不存在」，不会把缺失误报成链接。
- 每个系列只判一次，不逐文件 `lstat`；失败项与其它跳过原因共用 `failed` 明细。
- 前缀比对、`isImageReference()`、十分钟保护、删除前重取引用关系全部保留，链接检查是
  在前缀检查之外再加一道，不替代任何一道。

## 行为变化与兼容性

- `.img` 是链接的系列：扫描结果不变，点删除会全部跳过并逐项说明原因；不再有文件被误删。
- 正常目录：行为与之前一致。
- 接口形状不变（`failed` 里多一种原因文案）。

## 验证

- `pnpm exec vitest run test/server/image-prune.test.ts`：3 例通过（Junction 用例在本机
  Windows 上真实建链并判定为 false）。
- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck`、`check-undefined` 通过。
- 未在真实片库里构造「`.img` 指向另一系列」的集成场景：单测直接覆盖了判定函数；
  `runPrune()` 的跳过分支只加了一个条件，未另建集成夹具。

## 关联文档

- `docs/modules/server/image-prune.md`「四条安全边界」
- `server/AGENTS.md`「访问控制」不涉及本修复
