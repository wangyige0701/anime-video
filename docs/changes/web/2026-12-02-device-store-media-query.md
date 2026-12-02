# 设备形态改用媒体查询：手机切回 PC 时布局立刻更新

## 现象

浏览器里把视口从手机尺寸切回桌面尺寸（DevTools 设备模拟切回、或窗口拉宽），导航与详情页结构仍停在移动端形态，必须**再拖一下窗口**才恢复。

## 原因

`stores/device.ts` 原先这样写：

```ts
const resizeFunc = throttle(resize, 300);
resizeFunc();
window.addEventListener('resize', resizeFunc);
```

`@wang-yige/utils` 的 `throttle` 只在「首次调用」或「距上次执行已满 duration」时执行，**没有尾调用**：窗口期内到达的那次事件被直接丢掉。

- 从手机尺寸切回桌面只派发**一次** `resize`；
- 它若落在初始化那次调用的 300ms 窗口里（或紧接着上一次拖拽末尾），就被吞掉；
- 之后再没有新事件，`isMobile` 永远停在旧值，只能靠下一次拖拽把它救回来。

## 改法

判定改用媒体查询，交给 VueUse 的 `useMediaQuery`（项目已经依赖 `@vueuse/core`），并让 store 直接消费它：

```ts
// utils/device.ts
const browserWindow = typeof window === 'undefined' ? undefined : window;
const narrowViewport = useMediaQuery(NARROW_VIEWPORT_QUERY, { window: browserWindow });

export function useMobileWidth() {
	return narrowViewport;
}
```

```ts
// stores/device.ts
const isMobile = useMobileWidth();
const isDesktop = computed(() => !isMobile.value);
```

- `matchMedia` 的 `change` 每次真实变化只派发一次，不需要防抖，也不会被合并掉；
- 删掉了手写的 `createMediaRef`（`matchMedia` 缺失降级、`change` 监听、清理本来就得自己维护），粗指针与窄屏两个判定现在都是 `useMediaQuery`；
- 显式传 `window`：`useMediaQuery` 默认取 `@vueuse/core` **加载那一刻**的 window，测试里后桩的 window 赶不上；按本模块导入时的全局对象取，应用与测试看到同一个；
- 断点仍然只有一处（`NARROW_VIEWPORT_QUERY` 由 `MOBILE_BREAKPOINT` 拼出，`device-breakpoint` 测试盯着它和 SCSS 对齐）。

`stores/device.ts` 显式 `import { defineStore } from 'pinia'`，这样根 vitest 也能直接实例化 store（它没装 AutoImport 插件）。

## 验证

新增 `web/test/device-store.test.ts`（3 条）：初始化按视口判定、手机→桌面一次 `change` 就切换、桌面→手机同样即时生效。假视口只桩 `window.matchMedia`，`change` 回调由测试触发——正是旧实现会漏掉的那一次。

Edge 实测（每次只改一次视口，不追加任何事件）：

| 场景       | 结果                                          |
| ---------- | --------------------------------------------- |
| 393 → 1440 | `container` 立刻变 `desktop`，`.tab-bar` 消失 |
| 1440 → 393 | 立刻变 `mobile`，`.tab-bar` 出现              |
| 1440 → 600 | 立刻变 `mobile`                               |
| 600 → 1440 | 立刻变 `desktop`                              |
| 768 / 769  | 768 算移动端、769 算桌面，与 CSS 断点一致     |

`vue-tsc --build` 通过；全量 **82 文件 / 757 用例**通过（新增 store 3 条，`coarse-pointer` 6 条随实现调整了桩）。
