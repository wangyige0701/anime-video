# 切后台时 flush WebView cookie，避免重启后「没配对」

## 问题

安卓壳的配对凭据是 WebView 的 HttpOnly cookie（`anime-video-token`）。服务端在配对成功时
`Set-Cookie`，WebView 的 CookieManager 会收下并异步落盘——但**异步**意味着进程被系统回收时
可能还没写完。

壳里原本只有一处 `CookieManager.flush()`：`writeCookie()`，那是桥主动写入 token 的路径。
正常配对走的是服务端 `Set-Cookie`，不经过 `writeCookie()`，也就没有落盘保障。系统在后台
回收进程（或在最近任务里划掉）后，下次启动首页会重新请求 `/pair/status`，cookie 缺失 →
`paired: false` → 直接进配对页。

这与「重装客户端」是两回事：重装必然清空 app 私有数据（`allowBackup="false"`），谁来都救不了；
本条只解决**没重装、只是进程被杀**这一条路径。

## 改法

`MainActivity.onPause()` 里补一次 `CookieManager.getInstance().flush()`：

```kotlin
override fun onPause() {
	if (::webView.isInitialized) {
		webView.onPause()
	}
	CookieManager.getInstance().flush()
	super.onPause()
}
```

`onPause` 是官方推荐的落盘点（[CookieManager#flush]：在 app 可能被 kill 前调用）。切后台、
锁屏、进最近任务都会经过它，且不阻塞 UI（flush 是异步写盘）。

## 验证与限制

- 只在代码层核对：`CookieManager.flush()` 已在 `writeCookie()` 里验证过可编译、调用位置正确；
  本次没有在真机或模拟器上验证（项目约定：安卓模拟器已关闭，不做 adb 验证）。
- **需要重新打包 APK 才生效**，已装在手机上的旧壳不会变。
- 重装客户端仍然需要重新配对，这是平台行为，与本条无关。
