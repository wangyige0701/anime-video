# Bangumi 季标题：多来源之间加分隔符

## 现象

一季对应 Bangumi 多个条目时（例如正片 + OVA），预览里的季标题是「某动画 OVA」。空格连写会被读成一个标题，让人以为这一季只有 OVA，而实际是「正片 + OVA」的合集。

## 根因

`normalizeSeasonTitle()` 拼多个来源时用空格连接：

```ts
return extras.length ? `${base} ${extras.join(' / ')}` : base;
```

多条来源之间本来已经有 `/`，唯独第一条与第二条之间是空格——恰好是最容易被误读的位置。

## 改法

`server/src/integrations/bangumi/sync.ts`：统一用 `/` 连接所有来源。

```ts
return extras.length ? [base, ...extras].join(' / ') : base;
```

于是「某动画 + 某动画 OVA」变成「某动画 / OVA」，「某动画 + 某动画 OVA + 某动画 特别篇」变成「某动画 / OVA / 特别篇」。分隔符表明这是并列的几个来源，而不是一个名字带后缀。

**没有动提示词**：季标题完全由这条规则拼接，模型只给逐集标题（`parseAlignResult()` 的 `titles`），不存在「AI 决定季标题」的路径。为不存在的行为加提示词只会增加 token 与理解偏差。

## 验证

- `test/server/bangumi-sync.test.ts`：多来源用例期望值改为带分隔符；新增「多条目之间用分隔符，避免被读成一个标题」（OVA、三来源两条断言）；
- `pnpm exec tsc -p server/tsconfig.build.json`、全量 `vitest` 通过。
