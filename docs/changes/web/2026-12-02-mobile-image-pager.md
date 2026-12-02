# 移动端封面：单图不再预留分页器，多图分页器压在封面上

## 问题

窄屏详情页的封面只有 116×174，而分页器（`.dots`）固定要 30px 行高，两个后果：

1. **单图也没少**：`images <= 1` 时圆点不渲染，但 `.image-wrap` 靠 `.more-margin` 补了 30px `margin-bottom`（桌面用来和多图时的行高对齐），手机上就是封面下方一条凭空多出的空白，把「剧情简介」整段往下推。
2. **多图时整块比信息列还高**：封面 174 + 圆点 30 = 204，右侧信息列（标题 + 状态卡）通常只有 198 左右，于是图文块被分页器顶高，看着像封面被挤小、底下还空一块。

## 改法

只改窄屏（`@include device.mobile`），桌面逐像素不变：

```scss
.image-wrap.more-margin {
	margin-bottom: 0;
} // 单图：不再预留分页器高度

.image-container {
	position: relative;
	align-self: flex-start; // 不拉伸到信息列高度，否则圆点跑到列底
}

.dots {
	position: absolute;
	left: 50%;
	bottom: 6px;
	transform: translateX(-50%);
	height: auto;
	gap: 5px;
	padding: 3px 6px;
	border-radius: 999px;
	background-color: rgba(#000, 0.35); // 封面上半部分常是浅色，白点直接压上去看不见
}

.dot {
	--size: 6px;
	&::after {
		inset: -6px;
	} // 视觉 6px，热区扩到 18px
}
```

要点：

- 圆点从**占行高**改成**叠在封面底部**，封面能占满整列，分页器不再影响图片块的高度；6px 圆点 + 5px 间距 + 半透明胶囊底，116px 宽的封面上也看得清、点得中。
- `align-self: flex-start` 是必需的：`.top` 是 flex 行，默认 `stretch`，`.image-container` 会被拉伸到信息列高度，`position: absolute` 的圆点就会落到信息列底部而不是封面底部。
- 桌面端圆点仍是图下方 30px 高的一行（10px 圆点、8px 间距），实测容器 220×360、圆点 `position: static` 与改动前一致。

## 验证（Edge，393×812 / 1440×900）

| 场景                    | 改前                 | 改后                     |
| ----------------------- | -------------------- | ------------------------ |
| 单图 · 封面块高度       | 198（174 + 24 拉伸） | 174                      |
| 单图 · 「剧情简介」起点 | y=284                | y=260                    |
| 多图 · 封面块高度       | 204（174 + 30）      | 174                      |
| 多图 · 圆点             | 图下 30px 一行、10px | 封面底部 29×12 胶囊、6px |
| 多图 · 「剧情简介」起点 | y=290                | y=260                    |
| 桌面 · 圆点 / 容器      | 图下 30px / 220×360  | 完全一致                 |

点击第二个圆点仍能翻页（`.image` 的 `translateX` 从 0 变 -116，active 索引切到 1），控制台无报错。`vue-tsc --build` 与全量 `vitest` 通过。
