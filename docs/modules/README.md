# 模块文档规范

## 1. 定位

`docs/modules/` 保存**当前有效**的模块内部细节：状态流、调用时序、并发与缓存边界、失败恢复、调试入口、关键不变量。

它与其它文档的区别：

- `AGENTS.md`：跨模块的边界与约定，篇幅有限，只写必须让所有人知道的规则。
- `docs/modules/`：单个模块或子功能内部的“指挥手册”，可以写得更细，随实现一起演进。
- `docs/changes/`：一次改动的历史流水，只增不改。

## 2. 目录结构

```text
docs/modules/
├── README.md              # 本规范与模块地图
├── web/
│   ├── detail-episode-sort.md
│   ├── detail-season-sort.md
│   └── ...
├── server/
├── hls/
└── desktop/
```

- 目录与仓库子项目一一对应；跨项目共享契约写 `shared/`。
- 文件名使用 kebab-case 描述子功能，不带日期，例如 `detail-episode-sort.md`。

## 3. 什么时候新建

满足任一条件就新建，而不是继续往 `AGENTS.md` 里堆：

- 子功能实现细节预计超过 40 行说明；
- 存在状态机、异步时序、竞态处理、缓存或资源释放需要单独讲清；
- 需要给出调试入口、已知限制、扩展点；
- `AGENTS.md` 对应章节已明显超出“约定”的粒度。

新建后必须在对应 `AGENTS.md` 章节留下链接与一句话摘要，禁止两处重复维护同一段细节。

## 4. 文档结构

每份模块文档至少包含：

1. **职责边界**：这个子功能负责什么、不负责什么；
2. **状态与数据流**：谁持有状态、如何变化、失败如何回滚；
3. **关键约束**：不能破坏的不变量、性能与并发限制；
4. **扩展点与已知限制**；
5. **验证方式**：如何手工复现与检查。

## 5. 维护规则

- 文档描述“现在”，实现变化时**直接改写**对应段落，不做日期堆叠。
- 实现删除或替换后，必须删掉过时结论，不允许保留冲突描述。
- 每次改动涉及模块细节时，先更新模块文档，再补 `docs/changes/` 记录。
- 单文件超过约 300 行时按主题拆分，并在两处互相链接。

## 6. 模块地图

| 模块   | 文档                                                 | 摘要                                                                       |
| ------ | ---------------------------------------------------- | -------------------------------------------------------------------------- |
| web    | [bangumi-sync.md](web/bangumi-sync.md)               | Bangumi 同步面板：两步流程、差异对比规则、剧集布局约束与请求期关闭守卫     |
| web    | [detail-episode-sort.md](web/detail-episode-sort.md) | 详情页剧集拖拽排序：本地镜像、单条提交、失败回滚与季级加载态               |
| web    | [detail-season-sort.md](web/detail-season-sort.md)   | 详情页季拖拽排序：与集层的差异、`el-collapse` 容器接入与列表级加载态       |
| web    | [element-theme.md](web/element-theme.md)             | 组件库全局样式封装：`assets/elements` 分层、`d-*`/`l-*` 语义与权重陷阱     |
| web    | [first-load.md](web/first-load.md)                   | 首屏加载：全局遮罩状态、入口不能引入播放器库、服务端扫描并发与真实路径缓存 |
| web    | [index-filter.md](web/index-filter.md)               | 首页本地过滤与排序：状态持久化、月分割线、时间轴划选与布局约束             |
| web    | [image-render.md](web/image-render.md)               | 图片渲染件：canvas 压缩预算、固定目标宽度、预览原图与缓存/并发边界         |
| web    | [search.md](web/search.md)                           | 搜索结果页：路径参数、跳转时的 push/replace 规则、卡片复用                 |
| web    | [series-merge.md](web/series-merge.md)               | 首页系列合并：拖拽四阶段、`mergedIds` 单一数据源、叠层上限与季拼接         |
| server | [image-prune.md](server/image-prune.md)              | 零引用图片清理：扫描口径、三条安全边界、后台任务进度与 `@AdminOnly` 授权   |
