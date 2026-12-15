# 集数数字编辑移除确认按钮，失焦自动保存

- 日期：2026-12-15
- 模块：web
- 类型：优化

## 背景

详情页集卡片的集数数字编辑此前在输入框旁挂一颗保存图标按钮，并要求用户点按钮或回车才会保存；点别处失焦不会结束编辑，交互割裂。用户要求移除确认按钮，改为失焦自动保存，并在变化判断上避免无意义请求。

## 涉及文件

| 文件                                                                                            | 改动                                                                                                                                                                                                                                                | 原因                                          |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `web/src/components/detail/DetailSeason.vue`                                                    | 删除保存图标按钮与 `.number-action` 样式；`el-input` 加 `@blur="saveEpisodeNumber(row.episode)"`；`saveEpisodeNumber()` 保留 `status.sorting \|\| editingNumberId !== episode.id` 守卫与「与 `episode.episodeNumber ?? null` 相同则只收起编辑」判断 | 失焦 / Enter 保存、Esc 取消，值未变化不发请求 |
| `docs/modules/web/detail-episode-sort.md`、`docs/modules/web/season-detail.md`、`web/AGENTS.md` | 更新交互说明                                                                                                                                                                                                                                        | 文档与实现一致                                |

## 实现要点

- 三个出口都在输入框上：`@blur` 自动保存、`@keydown.enter.prevent` 保存、`@keydown.esc.prevent` 取消（清空 `editingNumberId`）。
- 保存前先校验格式（0 或正数、可小数），非法输入提示后保持编辑态；合法输入与 `episode.episodeNumber ?? null` 比较，相同则只 `cancelNumberEdit()`、不发请求（空输入与「原本没有集号」等价）。
- 晚到的 blur 守卫：Enter 保存成功或 Esc 取消会先清 `editingNumberId`，输入框卸载时/随后的 blur 进入 `saveEpisodeNumber()` 直接返回，不会重复发请求。
- 请求期间 `status.sorting` 为真，同样拦掉重复触发；请求失败保留编辑态供用户重试。

## 行为变化与兼容性

- 用户点别处即保存成功会立即提交；点卡片空白处这一下由既有 `editingPointerClick` 拦截，不会顺带开始播放。
- 未改值的失焦（如点开看一眼再离开）不再产生 `PUT /data/episode/:id/number` 请求。
- 没有改接口与数据层逻辑；无集号集仍留空编辑、清空即 `episodeNumber: null`。

## 验证

- `pnpm --filter web type-check`
- `pnpm --filter web exec vite build`
- `node scripts/check-vue-tags.mjs`
- 未做浏览器手工验证：需实际操作确认 Enter / Esc / 失焦 / 非法输入 / 未改值 5 条路径的焦点与请求行为。

## 关联文档

- `docs/modules/web/detail-episode-sort.md`
- `docs/modules/web/season-detail.md`
- `web/AGENTS.md`
