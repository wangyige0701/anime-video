# test 源码纳入编译数据库，修复编辑器解析 FFmpeg / gtest 头文件

- 日期：2026-12-05
- 模块：hls
- 类型：修复

## 背景

接入原生测试后，`hls/test/unit/hls_packet_timing_test.cpp` 与 `hls/test/integration/hls_media_test.cpp` 里的 `#include <libavcodec/avcodec.h>`、`<gtest/gtest.h>` 在编辑器里全部报导入错误（编译本身是正常的）。

根因是 IntelliSense 的数据来源：`.vscode/c_cpp_properties.json` 只指向 `build/compile_commands.json`，而 `build` 只编译发布目标（9 个条目，全部是 `src/*.cpp`）。cpptools 对**不在编译库里的文件**退回 `includePath`，那里只有 `${workspaceFolder}/**` 和 `node-addon-api`，没有 FFmpeg SDK 与 GoogleTest 的 include 目录。

## 目标与取舍

- **移动 test 目录不能解决**：`build` 的编译库只记录 CMake 实际编译的目标，把测试挪到 `src/test/` 依然只有发布目标条目，头文件照样解析不了。
- **不把 FFmpeg SDK 绝对路径写进 `c_cpp_properties.json`**：hls/AGENTS.md 明确要求这里只引用编译数据库、不维护个人路径。
- 采用：测试构建额外导出 `build-test/compile_commands.json`，`compileCommands` 改成**数组**同时读取两个库（cpptools 1.35 的 schema 支持 `string | string[]`，按文件逐个匹配）。
- 代价：首次克隆后需要跑一次 `npm test` 才会有测试源码的 IntelliSense；`build-test` 已被 Git 忽略，不存在时 cpptools 只在输出通道警告，不影响 `src/` 的解析。

## 涉及文件

| 文件                                | 改动                                              | 原因                                      |
| ----------------------------------- | ------------------------------------------------- | ----------------------------------------- |
| `hls/cmake-test.mjs`                | configure 加 `-DCMAKE_EXPORT_COMPILE_COMMANDS=ON` | 让测试构建产出自己的编译数据库            |
| `hls/.vscode/c_cpp_properties.json` | `compileCommands` 改为 `[build, build-test]` 数组 | 测试源码只在 `build-test` 库里            |
| `hls/AGENTS.md`                     | 更新编译数据库说明与原生测试章节                  | 记录"跑过 npm test 才有测试 IntelliSense" |

## 实现要点

- 两个库中会重复出现 `src/Hls.cpp` 等文件（`hls_media` 在测试目录里重新编译了一遍），两处命令的 include 集合一致，取哪个都能正常解析。
- `build-test/compile_commands.json` 里的测试条目已带 `-I<FFMPEG_ROOT>/include` 与 `-isystem .../_deps/googletest-src/googletest/include`，以及 `-DHLS_TEST_FIXTURE_DIR`。
- 不新增任何个人绝对路径；`FFMPEG_ROOT` 仍只存在于 `CMakeUserPresets.json`，由 `cmake-test.mjs` 读取后传给 CMake，进而写进编译库。

## 行为变化与兼容性

- 只影响编辑器解析和测试构建配置，运行时行为、`hls.node` 产物、`npm run build` / `build:q` 均不变。
- `npm test` 会额外写一个 `build-test/compile_commands.json`（体积约 20KB，已随目录一起被忽略）。

## 验证

- `npm test` 通过；`build-test/compile_commands.json` 共 21 条，包含 `test/unit/hls_packet_timing_test.cpp` 与 `test/integration/hls_media_test.cpp`，两者的编译命令都带 FFmpeg 与 GoogleTest include。
- 未验证项：没有在 VS Code 里实际打开文件确认波浪线消失（无法在此环境启动编辑器）。判定依据是 cpptools 1.35.6 的 schema 明确支持 `compileCommands` 数组，且条目内容与编译时一致。

## 关联文档

- `hls/AGENTS.md`：本地构建与个人配置、原生测试
