package com.animevideo.shell

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

/**
 * WebView 容器。
 *
 * 壳的职责只有四件事：把页面装进 WebView、把浏览器的交互能力补齐（自动播放、
 * 全屏、常亮、返回键）、把自签证书认下来、把 `/download` 与站外链接交给系统。
 * 播放、字幕、手势、快捷键全部在页面里，这里不做任何播放控制。
 */
class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private lateinit var config: ServerConfig
    private lateinit var database: DatabaseBridge
    private var fullscreenContainer: FrameLayout? = null
    private var fullscreenCallback: WebChromeClient.CustomViewCallback? = null
    private var lastBackPressedAt = 0L

    /** 页面推来的状态栏底色；退出全屏恢复系统栏后要重放一次 */
    private var pageStatusBarColor: Int? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val saved = DeviceStore.loadConfig(this)
        if (saved == null) {
            goToConnect(force = false)
            return
        }
        config = saved
        // 配置在但 token 解不出来（Keystore 被清、应用数据被部分清理）时无法访问接口，
        // 直接回连接页重新配对；壳没法用其他方式判断服务端是否还需要 token
        val token = DeviceStore.loadToken(this)
        if (token == null) {
            goToConnect(force = true, expired = true)
            return
        }
        // 整页就是播放器，进入即常亮；页面还会通过桥按播放状态开关一次，两者不冲突
        keepScreenOn(true)
        // 进程被系统回收后 cookie 可能已丢失，用本地 token 重新种一次
        writeCookie(token)
        database = DatabaseBridge(this)
        setupWebView()
        setContentView(webView)
        bindBackNavigation()
        webView.loadUrl(config.webUrl)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        webView = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                useWideViewPort = true
                loadWithOverviewMode = true
                cacheMode = WebSettings.LOAD_DEFAULT
                // 让服务端日志能区分「壳」与「浏览器」，排查播放问题时很有用
                userAgentString = "$userAgentString AnimeVideoShell/${BuildConfig.VERSION_NAME}"
            }
            webViewClient = ShellWebViewClient()
            webChromeClient = ShellChromeClient()
            addJavascriptInterface(NativeBridge(this@MainActivity, database), "__APP_NATIVE__")
            setDownloadListener { url, _, _, _, _ -> openExternally(Uri.parse(url)) }
        }
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            // 页面在 web 端口、接口在 api 端口：同站但跨源，cookie 需要显式允许
            setAcceptThirdPartyCookies(webView, true)
        }
    }

    private fun bindBackNavigation() {
        onBackPressedDispatcher.addCallback(this) {
            when {
                fullscreenContainer != null -> exitFullscreen(notifyWebView = true)
                else -> dispatchBack()
            }
        }
    }

    /**
     * 返回键：先问页面，再考虑退出。
     *
     * 不能直接用 `webView.canGoBack()` 决定：底部标签切换同样会留下历史记录，
     * 「首页 → 收藏 → 历史」会被当成三层页面一路退回去，用户既看不到提示也不知道
     * 退到哪儿了。页面侧只在确实有上一页（嵌套路由，例如详情页 → 首页）时才
     * `router.back()`；标签页没有上一页，返回交回壳，由壳做「再按一次退出」。
     */
    private fun dispatchBack() {
        webView.evaluateJavascript(BACK_SCRIPT) { result ->
            if (result.trim() == "true") {
                return@evaluateJavascript
            }
            // 页面没有内置回退（旧版本页面）时退回浏览器历史，避免返回键失灵
            if (webView.canGoBack()) {
                webView.goBack()
                return@evaluateJavascript
            }
            confirmExit()
        }
    }

    /** 两次返回间隔在窗口内才真的退出，否则只提示 */
    private fun confirmExit() {
        val now = SystemClock.elapsedRealtime()
        if (now - lastBackPressedAt <= EXIT_CONFIRM_WINDOW) {
            finish()
            return
        }
        lastBackPressedAt = now
        Toast.makeText(this, "再按一次退出", Toast.LENGTH_SHORT).show()
    }

    private fun writeCookie(token: String?) {
        if (token.isNullOrBlank()) {
            return
        }
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            // 服务端种的是 HttpOnly + SameSite=Strict，这里重建时不带 httponly：
            // CookieManager 会对 https 源自行处理，页面脚本不读它，效果等价
            setCookie(config.apiOrigin, "anime-video-token=$token; Path=/")
            flush()
        }
    }

    /** 页面通过桥开关常亮；桥调用发生在 JavaBridge 线程，切回主线程改窗口标志 */
    fun keepScreenOnFromPage(enabled: Boolean) {
        runOnUiThread {
            if (isFinishing || isDestroyed) {
                return@runOnUiThread
            }
            keepScreenOn(enabled)
        }
    }

    /**
     * 当前亮度（0..1）。
     *
     * 页面改过亮度时窗口属性会带一个覆盖值；没有覆盖值就退回系统亮度设置，
     * 否则第一次左滑会从 0 开始，画面直接变黑。
     */
    fun currentBrightness(): Double {
        val override = window.attributes.screenBrightness
        if (override >= 0f) {
            return override.toDouble()
        }
        val system = runCatching {
            Settings.System.getInt(contentResolver, Settings.System.SCREEN_BRIGHTNESS)
        }.getOrDefault(128)
        return (system / 255.0).coerceIn(0.0, 1.0)
    }

    /**
     * 页面推来的状态栏底色（`#RRGGBB`）。返回是否解析成功。
     *
     * 主题在页面里可切换，而壳不知道用户选了哪个配色，所以颜色由页面算好再送过来。
     * 图标明暗按亮度自己判断：当前五套配色算下来亮度都在 0.16 左右，实际一直是白图标。
     *
     * Android 15 上 `statusBarColor` 会随强制 edge-to-edge 一起失效，
     * 主题里用 `windowOptOutEdgeToEdgeEnforcement` 退出了那套强制，颜色才继续有效。
     */
    fun setStatusBarColorFromPage(color: String): Boolean {
        val parsed = runCatching { Color.parseColor(color) }.getOrNull() ?: return false
        pageStatusBarColor = parsed
        runOnUiThread { applyPageStatusBar() }
        return true
    }

    private fun applyPageStatusBar() {
        if (isFinishing || isDestroyed) {
            return
        }
        val color = pageStatusBarColor ?: return
        window.statusBarColor = color
        WindowInsetsControllerCompat(window, window.decorView).isAppearanceLightStatusBars =
            Color.luminance(color) > 0.5f
    }

    /**
     * 设置窗口亮度；`value < 0` 表示交还系统。
     *
     * 只改当前窗口，不写系统设置——不需要权限，退出播放器时也不会留下全局影响。
     */
    fun setBrightnessFromPage(value: Double) {
        runOnUiThread {
            if (isFinishing || isDestroyed) {
                return@runOnUiThread
            }
            val attributes = window.attributes
            attributes.screenBrightness = if (value < 0) {
                WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
            } else {
                value.toFloat().coerceIn(0.01f, 1f)
            }
            window.attributes = attributes
        }
    }

    private fun keepScreenOn(enabled: Boolean) {
        if (enabled) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    private fun goToConnect(force: Boolean, expired: Boolean = false) {
        startActivity(
            Intent(this, ConnectActivity::class.java)
                .putExtra(ConnectActivity.EXTRA_RECONNECT, force)
                .putExtra(ConnectActivity.EXTRA_PAIRING_EXPIRED, expired),
        )
        finish()
    }

    /** 页面上的「切换服务端 / 重新配对」入口：打开连接页并结束当前播放器界面 */
    fun openConnectFromPage(): Boolean {
        if (isFinishing || isDestroyed) {
            return false
        }
        runOnUiThread {
            if (!isFinishing && !isDestroyed) {
                goToConnect(force = true)
            }
        }
        return true
    }

    /** 当前保存的服务端配置，供页面「连接」设置展示；从未配对过返回 null */
    fun currentServerInfo(): ServerConfig? =
        DeviceStore.loadConfig(this) ?: if (::config.isInitialized) config else null

    /**
     * 网页内重新配对后同步 token。
     *
     * token 来自服务端响应，必须原样保存；这里只拒绝空串、过长或含空白/控制字符的异常值，
     * 防止页面被注入脚本后把任意内容写进加密存储。同步落盘并立刻重写 WebView cookie，
     * 保证下次启动不会用旧 token 把新 cookie 顶掉。
     */
    fun updateTokenFromPage(token: String): Boolean {
        if (token.isBlank() || token.length > 512 || token.any { it.isWhitespace() || it.code < 0x20 }) {
            return false
        }
        if (!DeviceStore.updateToken(this, token)) {
            return false
        }
        runOnUiThread { writeCookie(token) }
        return true
    }

    private fun openExternally(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "没有可以打开该链接的应用", Toast.LENGTH_SHORT).show()
        }
    }

    private inner class ShellWebViewClient : WebViewClient() {

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url
            // 壳自己的入口：页面在连不上时给的「重新连接」，交给系统浏览器会白屏
            if (uri.scheme == SCHEME_RECONNECT) {
                goToConnect(force = true)
                return true
            }
            // 安装包交给系统下载器：壳不承担安装，也就不需要安装权限与 ROM 适配
            if (uri.path?.startsWith("/download") == true) {
                openExternally(uri)
                return true
            }
            // 站外链接一律外跳，避免把浏览器塞进播放器里
            if (!uri.host.equals(config.host, ignoreCase = true)) {
                openExternally(uri)
                return true
            }
            return false
        }

        /**
         * 自签证书：指纹等于配对时确认的那一份才放行。
         *
         * 不做「忽略所有证书错误」——那等于把同网段的中间人一并接受。指纹是
         * 首次连接时用户核对过（或发现广播带来）的值，改了就不认识。
         */
        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            val actual = CertTrust.fingerprintOf(error.certificate)
            if (actual != null && CertTrust.matches(config.fingerprint, actual)) {
                handler.proceed()
                return
            }
            handler.cancel()
            showOfflinePage("服务器证书与本机记录的不一致。如果电脑上重新签发了证书，请重新配对。")
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) {
                showOfflinePage(error.description?.toString().orEmpty())
            }
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            // 主文档 4xx 多半是 Host 校验拒绝（换了访问地址/端口）或路径不对，
            // 不能当成配对失效：Web 静态服务不校验 token，误判会把已配对用户踢去重新配对。
            // 留在兜底页说明状态，重试与重新发现服务入口都还在。
            if (request.isForMainFrame && response.statusCode in 400..499) {
                showOfflinePage("服务端返回 HTTP ${response.statusCode}，请确认访问地址与服务状态后重试。")
            }
        }
    }

    private inner class ShellChromeClient : WebChromeClient() {

        /**
         * WebView 会给**没有 poster** 的 `<video>` 画一张默认占位图（一个大播放按钮），
         * 加载期间就压在画面上，和页面自己的加载动画叠在一起。返回 1×1 透明图即等于不画。
         *
         * 页面侧同时给 video 设了透明 poster（见 `web/src/video/components/VideoPlayer.vue`）：
         * 老版本壳没更新时也能挡住，两处是同一件事的两道保险。
         */
        override fun getDefaultVideoPoster(): Bitmap? =
            Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)

        override fun onShowCustomView(view: View, callback: WebChromeClient.CustomViewCallback) {
            if (fullscreenContainer != null) {
                callback.onCustomViewHidden()
                return
            }
            val root = window.decorView as? FrameLayout ?: return
            val container = FrameLayout(this@MainActivity).apply {
                setBackgroundColor(Color.BLACK)
                addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            }
            root.addView(
                container,
                FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
            )
            webView.visibility = View.GONE
            fullscreenContainer = container
            fullscreenCallback = callback
            // 播放全屏一律横屏：竖屏看 16:9 的番剧画面只有中间一条
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            hideSystemBars()
        }

        /** 页面自己退出全屏（Esc、按钮）时进来，不要再回调 `onCustomViewHidden`，否则重入 */
        override fun onHideCustomView() {
            exitFullscreen(notifyWebView = false)
        }
    }

    private fun exitFullscreen(notifyWebView: Boolean) {
        val container = fullscreenContainer ?: return
        val root = window.decorView as? FrameLayout
        root?.removeView(container)
        fullscreenContainer = null
        webView.visibility = View.VISIBLE
        // 恢复成与清单一致的竖屏：用 UNSPECIFIED 会交还给传感器，
        // 在横置的平板/模拟器上退出全屏后又躺回去
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        showSystemBars()
        if (notifyWebView) {
            fullscreenCallback?.onCustomViewHidden()
        }
        fullscreenCallback = null
    }

    private fun hideSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            // 画面延伸到刘海区；页面侧用 env(safe-area-inset-*) 把控件让开
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
    }

    private fun showSystemBars() {
        WindowInsetsControllerCompat(window, window.decorView).show(WindowInsetsCompat.Type.systemBars())
        // 退出全屏必须把布局交还给系统栏：`hideSystemBars()` 设过 `decorFits=false`，
        // 只 `show()` 系统栏是不会恢复布局的。不恢复的话整个应用会一直 edge-to-edge，
        // 页面顶栏（搜索栏）被状态栏压住——进过一次全屏之后就再也回不来。
        WindowCompat.setDecorFitsSystemWindows(window, true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                // 恢复默认：内容不再画进刘海区，页面自己也不用再让开
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT
            }
        }
        // 部分 ROM 在系统栏重新出现时会把颜色重置回主题默认值，这里补一次
        applyPageStatusBar()
    }

    /** 连不上时的本地兜底页：不依赖任何网络资源，按钮直接重试或回连接页 */
    private fun showOfflinePage(reason: String) {
        val message = escapeHtml(reason.ifBlank { "无法连接到电脑" })
        val target = config.webUrl
        val html = """
            <!doctype html>
            <html lang="zh-CN"><head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <style>
              html,body{height:100%;margin:0;background:#111214;color:#e8eaed;
                font:15px/1.6 -apple-system,system-ui,"Noto Sans SC",sans-serif}
              main{height:100%;display:flex;flex-direction:column;justify-content:center;
                align-items:center;padding:32px;text-align:center;box-sizing:border-box}
              h1{font-size:18px;margin:0 0 10px;font-weight:600}
              p{color:#9aa0a6;margin:0 0 28px;word-break:break-all;max-width:32em}
              .actions{display:flex;gap:12px;flex-wrap:wrap;justify-content:center}
              a{padding:12px 22px;border-radius:10px;border:1px solid #2c2f35;background:#1b1d21;
                color:#e8eaed;text-decoration:none;font-size:15px}
            </style></head>
            <body><main>
              <h1>连接不到电脑</h1>
              <p>$message</p>
              <div class="actions">
                <a href="$target">重试</a>
                <a href="$SCHEME_RECONNECT://open">重新发现服务</a>
              </div>
            </main></body></html>
        """.trimIndent()
        webView.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
    }

    private fun escapeHtml(text: String) = text
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace("\"", "&quot;")

    override fun onResume() {
        super.onResume()
        if (::webView.isInitialized) {
            webView.onResume()
        }
    }

    override fun onPause() {
        // 切后台暂停视频解码：声音不该在后台继续响，页面自己的 visibilitychange 也会暂停播放
        if (::webView.isInitialized) {
            webView.onPause()
        }
        // 配对成功后服务端种的登录 cookie 由 WebView 自动收下，但只有 flush 才保证写进
        // 持久化存储。只在桥里配对那一次 flush 是不够的：进程被系统回收时，页面加载时
        // 写入的 cookie 可能还没落盘，下次启动就变成「没配对」。
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onDestroy() {
        // 没配置过时 onCreate 会直接跳连接页，这两个字段都没初始化
        if (::webView.isInitialized) {
            runCatching { exitFullscreen(notifyWebView = false) }
            webView.destroy()
        }
        if (::database.isInitialized) {
            database.close()
        }
        super.onDestroy()
    }

    private companion object {
        /** 自定义 scheme：页面用它把「重新连接」交回壳，而不是当成一个 404 路径 */
        const val SCHEME_RECONNECT = "animevideo"

        /** 页面侧注册的返回处理；返回 `true` 表示这次返回已经被页面消费掉 */
        const val BACK_SCRIPT =
            "typeof window.__APP_HANDLE_BACK__ === 'function' ? window.__APP_HANDLE_BACK__() : false"

        /** 两次返回的间隔窗口，超过就只提示不退出 */
        const val EXIT_CONFIRM_WINDOW = 2000L
    }
}
