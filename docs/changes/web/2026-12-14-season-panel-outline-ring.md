# 季面板轮廓改画在根节点上（box-shadow 环）

## 问题

切换季面板的展开 / 收起时，面板底部会「闪」出一条线：展开动画刚开始，标题栏下面立刻出现一条 1px 底边，随后贴着动画边缘往下扫到底。

原因是轮廓被拆成三份、且都在参与动画的盒子上：

- 标题栏 `border: var(--border)` + `border-bottom: 0`，收起态再补 `border-bottom`；
- 内容区 `__wrap` 自带 `border-inline` 与 `border-bottom`，而 `__wrap` 的高度**就是**折叠动画的高度（Element 用 `max-height` 过渡），底边自然跟着动画边缘走；
- Element 自己的 `.el-collapse-item__wrap` 默认还有一条 `border-bottom`，同样跟着动。

另外 `border` 会进盒模型：折叠动画按 `scrollHeight` 量高度，切换瞬间多出/少掉 1px，收尾时还会再跳一下。

## 改法

整块面板的轮廓**只画一次**，画在根节点 `.el-collapse-item.season` 上，用 `box-shadow: 0 0 0 1px`：

```scss
.season {
	--ring: 0 0 0 1px #{map.get(token.$theme, 'l-4')};
	border: 0;
	border-radius: var(--radius);
	box-shadow: var(--ring);
}
```

- `box-shadow` 不占布局、不参与 `scrollHeight` 测量，收起态与展开态共用同一条轮廓，动画过程中环跟着盒子边缘平滑移动，不会在标题栏下面冒出一条独立的线。
- 标题栏：`border: 0`，只留吸顶、底色、顶部圆角与吸顶渐变；去掉原来的 hover 改边框（改的是同色，本来就没有效果）。
- 内容区：`border: 0`（必须显式清零 Element 的默认底边），保留底部圆角。
- 收起态：标题栏补四角圆角，避免方角盖住根节点的圆角轮廓。
- `--el-collapse-border-color` 在这个子树里已无人引用，一并删除。

## 验证

- 展开逐帧采样根节点高度（42 帧）：单调增长、无回跳，收尾停在 427.55px，没有「多 1px 再缩回」的跳动。
- 把 `__wrap` 高度冻结在 150px 模拟动画中途截图：面板是完整的圆角矩形环，标题与内容之间没有横线，底部只有环本身的一条边。
- 收起态截图：单条圆角轮廓、四角闭合。
- 计算值：根节点 `border: 0` + `box-shadow: rgb(163,144,255) 0 0 0 1px`；标题栏与内容区 `border: 0`。

文档同步 `web/AGENTS.md` 的面板边框段落（含 `--ring` 的插值说明）。
