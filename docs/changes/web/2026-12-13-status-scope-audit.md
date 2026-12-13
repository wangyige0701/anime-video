# 状态引用适用边界复核：两个单布尔弹层改回 ref

- 日期：2026-12-13
- 模块：web
- 类型：规范

## 背景

`useVueStatusRef()` 在前几轮被当成「所有布尔状态都得换」的规则执行过一轮，产物里出现了为单个布尔专门写的 7 行翻译函数：

```ts
const status = useVueStatusRef('visible');
function setVisible(value: boolean) {
	if (value) {
		status.onVisible();
		return;
	}
	status.offVisible();
}
```

状态引用比 `ref` 多一层 `customRef` 与代理，它的价值在于「一个对象里放一组开关 + 命名转换（`onXxx/offXxx/toggleXxx`）」。单个布尔、且唯一写入口就是 `v-model` 时，这层转换没有任何语义可表达，只是把 `ref` 的赋值绕了一圈。

## 复核结论

逐文件看过 55 处状态引用（改后 53 处，两处换成 `ref`），按「读起来是否更简单」分成三类：

- **改回 `ref`（2 处）**：`DetailStatus.vue`、`DetailTypes.vue` 的弹层显隐。它们各只有一个布尔，写入口只有 `el-popover` 的 `v-model:visible`，模板里也只是 `visible ? 'hover' : ''`。现在是一行 `const visible = ref(false)` + `v-model:visible="visible"`，删掉 26 行翻译代码。
- **保留状态引用（成组）**：`DetailDescription`（4 个）、`DetailSeason`（3 个）、`ImageCleanupCard`（4 个）、各设置卡片、`useBangumiSync`（4 个）、`IndexFilterBar`（3 个）等——多个开关一起读、一起复位，命名转换确实在表达语义。
- **保留状态引用（单个数但有多处业务动作）**：`SearchScope`、`MainSeasonSwitch`、`VideoSeekPreview` 等虽然只有一个布尔，但开 / 关散在多个交互分支（点击外部、Esc、选中后收起），`onOpen/offOpen` 比 `open.value = false` 更能说明「这一步在做什么」。差异不大，不做无收益的重写。

`web/AGENTS.md` 的布尔状态一节补了判断口径：**有没有非赋值的语义**——只是开 / 关用 `ref`；有业务含义或要和其它开关一起读才用状态引用；评审按「读起来更简单」判断，不按「是否用了 status-ref」判断。

## 验证

- Playwright 实测（详情页 1440 宽）：点状态胶囊 → 弹层可见、`hover` class 生效；点类型胶囊 → 同上；点空白处 → 弹层收起、`hover` 移除；0 console error。
- `vue-tsc`、`check-vue-tags`、`oxfmt --check`、全量测试 149 文件 / 1431 例通过。
