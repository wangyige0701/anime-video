package com.animevideo.shell

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.wifi.WifiManager
import android.os.Bundle
import android.text.InputFilter
import android.text.InputType
import android.view.inputmethod.EditorInfo
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity

/**
 * 首次连接的引导页：发现 → 确认指纹 → 输入配对码。
 *
 * 三步都在这一屏完成，不引 Fragment 或导航库——壳只有两个界面，用两个 Activity
 * 已经够，多一层框架只会多几百 KB 和一堆状态同步问题。
 *
 * 所有网络操作都在工作线程，回来时统一切主线程；Activity 已销毁则丢弃结果。
 */
class ConnectActivity : ComponentActivity() {

    private lateinit var discoverButton: Button
    private lateinit var resultsContainer: LinearLayout
    private lateinit var statusView: TextView
    private lateinit var manualInput: EditText
    private lateinit var pairingGroup: LinearLayout
    private lateinit var pairingTarget: TextView
    private lateinit var pairingFingerprint: TextView
    private lateinit var pairingCode: EditText
    private lateinit var pairingButton: Button
    private lateinit var scrollView: ScrollView

    private var target: ServerConfig? = null
    private var busy = false
    private var multicastLock: WifiManager.MulticastLock? = null
    /** 由主界面因 401/403 踢回来：token 失效，此时不能再提供「继续连接」入口，否则来回弹 */
    private var pairingExpired = false
    /** 本机已保存的服务端与 token；连接页的一切自动选择都要先尊重这份已配对身份 */
    private var savedConfig: ServerConfig? = null
    private var savedToken: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val force = intent.getBooleanExtra(EXTRA_RECONNECT, false)
        pairingExpired = intent.getBooleanExtra(EXTRA_PAIRING_EXPIRED, false)
        savedConfig = DeviceStore.loadConfig(this)
        savedToken = DeviceStore.loadToken(this)
        // 配置与 token 都在才算「配对过」：只有配置没有 token 时进主界面也会被立刻踢回来
        if (!force && savedConfig != null && savedToken != null) {
            openPlayer()
            return
        }
        setContentView(buildContentView())
        if (pairingExpired) {
            setStatus(getString(R.string.pair_expired), error = true)
            // token 失效时还记得上次的服务端：直接把配对卡片摆好，不必等发现才知道往哪连
            savedConfig?.let { showPairing(it) }
        }
        // 进页面自动搜一次：多数场景服务端就在同一个局域网里，
        // 不该让用户先点一下才知道能不能连上
        startDiscovery()
    }

    override fun onDestroy() {
        releaseMulticastLock()
        super.onDestroy()
    }

    private fun buildContentView(): View {
        val scroll = ScrollView(this).apply {
            /*
             * 不要开 `isFillViewport`：它会在内容比视口矮时用「视口高度」重新测量子布局，
             * 子布局被钉成固定高之后，最后一个卡片只能拿到剩余空间，卡片里的输入框
             * 与按钮会被压成 0 高（配对卡片正好是最后一个）。
             */
            isVerticalScrollBarEnabled = false
            setBackgroundColor(color(R.color.shell_background))
        }
        scrollView = scroll
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(36), dp(20), dp(40))
        }
        scroll.addView(root)

        root.addView(header(), matchWrap())

        /*
         * 已经配对过、只是这次没连上的情况：给一条「继续连接」的捷径。
         * token 还留着，回去不需要重新输入配对码——这正是二次进入不该再要码的地方。
         */
        if (!pairingExpired) {
            savedConfig
                ?.takeIf { savedToken != null }
                ?.let { saved ->
                    root.addView(
                        secondaryButton(getString(R.string.continue_label, saved.host)) { openPlayer() },
                        matchWrap(top = 20, height = dp(48)),
                    )
                }
        }

        discoverButton = primaryButton(getString(R.string.discover_button)) { startDiscovery() }
        root.addView(discoverButton, matchWrap(top = 20, height = dp(48)))

        resultsContainer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(resultsContainer, matchWrap(top = 8))

        root.addView(orDivider(), matchWrap(top = 22))

        root.addView(sectionTitle(getString(R.string.manual_title)), matchWrap(top = 22))

        val manualRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        manualInput = EditText(this).apply {
            hint = getString(R.string.manual_hint)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setSingleLine()
            gravity = Gravity.CENTER_VERTICAL
            setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 15f)
            setTextColor(color(R.color.shell_text))
            setHintTextColor(color(R.color.shell_muted))
            background = fieldBackground()
            setPadding(dp(14), 0, dp(14), 0)
        }
        manualRow.addView(
            manualInput,
            LinearLayout.LayoutParams(0, dp(48), 1f).apply { marginEnd = dp(10) },
        )
        manualRow.addView(
            secondaryButton(getString(R.string.manual_button)) { connectManually() },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48)),
        )
        root.addView(manualRow, matchWrap(top = 10))

        root.addView(
            label(getString(R.string.manual_example), 11f, color(R.color.shell_muted)).apply {
                setPadding(0, dp(8), 0, 0)
            },
            matchWrap(),
        )

        statusView = label("", 13f, color(R.color.shell_muted)).apply {
            setPadding(0, dp(12), 0, 0)
        }
        root.addView(statusView, matchWrap())

        pairingGroup = buildPairingGroup()
        root.addView(pairingGroup, matchWrap(top = 24))

        return scroll
    }

    private fun header(): View {
        // 本方法不是 Context 扩展，样式函数必须显式指定 receiver
        val container = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        container.addView(
            label(getString(R.string.connect_title), 26f, color(R.color.shell_text), bold = true),
        )
        container.addView(
            label(getString(R.string.connect_subtitle), 13f, color(R.color.shell_muted)).apply {
                setPadding(0, dp(10), 0, 0)
                setLineSpacing(0f, 1.4f)
            },
        )
        return container
    }

    /** 分区小标题：比正文小一号、加字距，做成「标签」而不是「标题」，不与主标题抢层级 */
    private fun sectionTitle(text: CharSequence): TextView =
        label(text, 12f, color(R.color.shell_muted), bold = true).apply {
            letterSpacing = 0.08f
        }

    /**
     * 「或」分隔。
     *
     * 搜索与手动输入是并列的两条路，原来上下紧挨着、又没有过渡，
     * 看上去像是「填 IP → 点搜索」的先后关系。
     */
    private fun orDivider(): View {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val lineParams = LinearLayout.LayoutParams(0, dp(1), 1f)
        row.addView(View(this).apply { setBackgroundColor(color(R.color.shell_stroke)) }, lineParams)
        row.addView(
            label("或", 11f, color(R.color.shell_muted)).apply { setPadding(dp(12), 0, dp(12), 0) },
        )
        row.addView(View(this).apply { setBackgroundColor(color(R.color.shell_stroke)) }, lineParams)
        return row
    }

    private fun buildPairingGroup(): LinearLayout {
        val group = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            background = cardBackground()
            setPadding(dp(18), dp(18), dp(18), dp(18))
        }
        group.addView(label(getString(R.string.pair_title), 15f, color(R.color.shell_text), bold = true))

        pairingTarget = label("", 13f, color(R.color.shell_text)).apply { setPadding(0, dp(8), 0, 0) }
        group.addView(pairingTarget, matchWrap())

        /*
         * 证书指纹 95 个字符，整段铺开要占四行还压掉下面所有内容。
         * 默认单行、中间省略（保留首尾两组便于人眼比对），点一下展开全部。
         */
        pairingFingerprint = label("", 10f, color(R.color.shell_muted)).apply {
            typeface = android.graphics.Typeface.MONOSPACE
            setPadding(0, dp(8), 0, 0)
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
            setOnClickListener { toggleFingerprint() }
        }
        group.addView(pairingFingerprint, matchWrap())

        group.addView(
            label(getString(R.string.pair_fingerprint_hint), 11f, color(R.color.shell_muted)).apply {
                setPadding(0, dp(8), 0, 0)
                setLineSpacing(0f, 1.35f)
            },
            matchWrap(),
        )

        pairingCode = EditText(this).apply {
            hint = getString(R.string.pair_hint)
            inputType = InputType.TYPE_CLASS_NUMBER
            setSingleLine()
            filters = arrayOf(InputFilter.LengthFilter(PAIRING_CODE_LENGTH))
            setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 22f)
            gravity = Gravity.CENTER
            letterSpacing = 0.3f
            setTextColor(color(R.color.shell_text))
            setHintTextColor(color(R.color.shell_muted))
            background = fieldBackground()
            setPadding(0, dp(12), 0, dp(12))
            // 输入 6 位后直接按键盘的「完成」提交，不用再把键盘收起来找按钮
            imeOptions = EditorInfo.IME_ACTION_DONE
            setOnEditorActionListener { _, actionId, _ ->
                if (actionId == EditorInfo.IME_ACTION_DONE) {
                    submitPairing()
                    true
                } else {
                    false
                }
            }
        }
        group.addView(pairingCode, matchWrap(top = 16))

        pairingButton = primaryButton(getString(R.string.pair_button)) { submitPairing() }
        group.addView(pairingButton, matchWrap(top = 14, height = dp(48)))

        // 配对码从哪来必须写在这一屏：用户拿不到码就卡死在这里
        group.addView(
            label(getString(R.string.pair_help), 11f, color(R.color.shell_muted)).apply {
                setPadding(0, dp(14), 0, 0)
                setLineSpacing(0f, 1.35f)
            },
            matchWrap(),
        )
        return group
    }

    /** 指纹在「一行省略」与「全部展开」之间切换，展开后高度变化由 ScrollView 吸收 */
    private fun toggleFingerprint() {
        val expanded = pairingFingerprint.maxLines != 1
        pairingFingerprint.maxLines = if (expanded) 1 else 8
        pairingFingerprint.ellipsize = if (expanded) android.text.TextUtils.TruncateAt.MIDDLE else null
    }

    private fun startDiscovery() {
        if (busy) {
            return
        }
        busy = true
        discoverButton.isEnabled = false
        discoverButton.text = getString(R.string.discover_scanning)
        resultsContainer.removeAllViews()
        // 配对失效的提示要留到用户看到配对卡片为止，别被这次自动扫描的占位文案冲掉
        if (!pairingExpired) {
            setStatus("")
        }
        acquireMulticastLock()

        Thread {
            val found = runCatching { Discovery.probe() }.getOrDefault(emptyList())
            postUi {
                releaseMulticastLock()
                busy = false
                discoverButton.isEnabled = true
                discoverButton.text = getString(R.string.discover_button)
                renderResults(found)
            }
        }.start()
    }

    private fun renderResults(found: List<DiscoveredServer>) {
        resultsContainer.removeAllViews()
        if (found.isEmpty()) {
            // 同上：配对失效时保留原因，比「没发现服务」更有用
            if (!pairingExpired) {
                setStatus(getString(R.string.discover_empty))
            }
            return
        }
        val saved = savedConfig
        // 已配对过的服务端排最前：正式服务与开发服务同时在线时，不让开发端口排在前面误导用户
        val ordered = if (saved == null) found else found.sortedByDescending { matchesSaved(it, saved) }
        for (server in ordered) {
            val announcement = server.announcement
            val matched = saved != null && matchesSaved(server, saved)
            val title = "${announcement.name} · ${server.address}:${announcement.webPort}" +
                if (matched) " · 已配对" else ""
            resultsContainer.addView(actionButton(title) { chooseServer(server) }, matchWrap(top = 8, height = dp(48)))
        }
        // 只在这是全新配对（本机没有保存任何服务端）且只发现一台时自动选中；
        // 已经配对过的设备绝不自动跳到另一台服务端的配对卡片上，那是「重启又要配对码」的来源
        if (savedConfig == null && savedToken == null && ordered.size == 1) {
            chooseServer(ordered.first())
        }
    }

    /**
     * 发现结果与已保存的服务端是否是同一台。
     *
     * 按 host + 两个端口 + scheme 比较：正式服务与开发服务通常就在同一台电脑、同一个 IP 上，
     * 只比 IP 会把 3020/3021 误认成 47824/47823。指纹仅在双方都有值时比较（广播可能不带指纹）。
     */
    private fun matchesSaved(server: DiscoveredServer, saved: ServerConfig): Boolean {
        val announcement = server.announcement
        val secure = if (BuildConfig.DEBUG) announcement.secure else true
        if (!saved.host.equals(server.address, ignoreCase = true)) {
            return false
        }
        if (saved.webPort != announcement.webPort || saved.apiPort != announcement.apiPort) {
            return false
        }
        if (saved.secure != secure) {
            return false
        }
        val broadcastFingerprint = announcement.fingerprint.orEmpty()
        if (secure && broadcastFingerprint.isNotBlank() && !CertTrust.matches(saved.fingerprint, broadcastFingerprint)) {
            return false
        }
        return true
    }

    /** 目标配置与已保存身份一致且 token 仍有效时，可直接回播放器，不再问配对码 */
    private fun canReuseSaved(config: ServerConfig): Boolean {
        val saved = savedConfig ?: return false
        if (pairingExpired || savedToken == null) {
            return false
        }
        if (!saved.host.equals(config.host, ignoreCase = true)) {
            return false
        }
        if (saved.webPort != config.webPort || saved.apiPort != config.apiPort || saved.secure != config.secure) {
            return false
        }
        return !config.secure || CertTrust.matches(saved.fingerprint, config.fingerprint)
    }

    private fun chooseServer(server: DiscoveredServer) {
        val announcement = server.announcement
        // 明文只对 debug 包开放：发布包无论广播说什么都按 https 连
        val secure = if (BuildConfig.DEBUG) announcement.secure else true
        val fingerprint = announcement.fingerprint.orEmpty()
        if (secure && fingerprint.isBlank()) {
            // https 但广播里没有指纹（服务端还没签发证书）：握手一次把证书取回来再确认
            probeAndPrepare(server.address, announcement.apiPort, announcement.name, announcement.webPort, secure = true)
            return
        }
        val config = ServerConfig(
            name = announcement.name,
            host = server.address,
            webPort = announcement.webPort,
            apiPort = announcement.apiPort,
            fingerprint = fingerprint,
            secure = secure,
        )
        if (canReuseSaved(config)) {
            openPlayer()
            return
        }
        showPairing(config)
    }

    private fun connectManually() {
        val input = manualInput.text?.toString()?.trim().orEmpty()
        if (input.isEmpty()) {
            setStatus("请先填写服务端的 IP 地址", error = true)
            return
        }
        // 允许显式写 http:// 走明文（仅 debug）；不写就按 https 处理
        val plain = input.startsWith("http://", ignoreCase = true)
        if (plain && !BuildConfig.DEBUG) {
            setStatus("发布版只支持 https 连接", error = true)
            return
        }
        val rest = input
            .removePrefix("https://").removePrefix("http://")
            .removePrefix("HTTPS://").removePrefix("HTTP://")
            .substringBefore('/')
        val host = rest.substringBefore(':').trim()
        if (host.isEmpty()) {
            setStatus("地址格式不对，填 IP 或 IP:端口", error = true)
            return
        }
        val apiPort = rest.substringAfter(':', "").toIntOrNull() ?: DEFAULT_API_PORT
        // 只给了 IP 时按默认端口推断：两个端口连号，web = api - 1
        probeAndPrepare(host, apiPort, "anime-video", apiPort - 1, secure = !plain)
    }

    private fun probeAndPrepare(host: String, apiPort: Int, name: String, webPort: Int, secure: Boolean) {
        if (busy) {
            return
        }
        busy = true
        setStatus(getString(R.string.loading))
        Thread {
            val result = runCatching { PairingClient.probe(host, apiPort, secure) }
            postUi {
                busy = false
                result.onSuccess { fingerprint ->
                    val config = ServerConfig(name, host, webPort, apiPort, fingerprint, secure)
                    if (canReuseSaved(config)) {
                        openPlayer()
                    } else {
                        showPairing(config)
                    }
                }.onFailure { error ->
                    setStatus("连接失败：${error.message ?: "未知错误"}", error = true)
                }
            }
        }.start()
    }

    private fun showPairing(config: ServerConfig) {
        target = config
        pairingGroup.visibility = View.VISIBLE
        // 端口分行写：连错端口是最常见的失败原因，把 Web 与接口两个端口都摊开
        val marker = if (config.secure) "" else "\n明文连接（debug）· 不校验证书"
        pairingTarget.text = "目标：${config.host}\nWeb ${config.webPort} · 接口 ${config.apiPort}$marker"
        pairingFingerprint.text = config.fingerprint.ifBlank { "—" }
        pairingFingerprint.maxLines = 1
        pairingFingerprint.ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
        pairingCode.text?.clear()
        setStatus("")
        pairingCode.requestFocus()
        /*
         * 输入框聚焦后软键盘会把窗口压矮（`adjustResize`），配对卡片的下半截（输入框与
         * 「配对并进入」）会被裁掉。等这一轮布局结束后把卡片滚到可视区底部。
         */
        scrollView.post { scrollView.smoothScrollTo(0, pairingGroup.bottom) }
    }

    private fun submitPairing() {
        val config = target ?: return
        val code = pairingCode.text?.toString()?.trim().orEmpty()
        if (code.length != PAIRING_CODE_LENGTH || code.any { !it.isDigit() }) {
            setStatus("配对码是 $PAIRING_CODE_LENGTH 位数字", error = true)
            return
        }
        if (busy) {
            return
        }
        busy = true
        pairingButton.isEnabled = false
        setStatus(getString(R.string.loading))

        Thread {
            val result = runCatching {
                PairingClient.pair(config.host, config.apiPort, config.fingerprint, code, config.secure)
            }
            postUi {
                busy = false
                pairingButton.isEnabled = true
                result.onSuccess { token ->
                    if (!DeviceStore.save(this, config, token)) {
                        setStatus("配对成功但保存凭据失败，请重试", error = true)
                        return@onSuccess
                    }
                    writeCookie(config, token)
                    openPlayer()
                }.onFailure { error ->
                    setStatus(error.message ?: "配对失败", error = true)
                }
            }
        }.start()
    }

    private fun writeCookie(config: ServerConfig, token: String) {
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setCookie(config.apiOrigin, "anime-video-token=$token; Path=/")
            flush()
        }
    }

    private fun openPlayer() {
        startActivity(Intent(this, MainActivity::class.java))
        finish()
    }

    /**
     * 状态行。
     *
     * 失败用红色、过程提示用弱化色：原来两者同一个灰，出错时和「正在连接…」长得一样，
     * 用户分不清是卡住了还是报错了。
     */
    private fun setStatus(text: String, error: Boolean = false) {
        statusView.text = text
        statusView.setTextColor(color(if (error) R.color.shell_danger else R.color.shell_muted))
    }

    /** 广播接收：部分 ROM 只在持有 MulticastLock 时才把广播交给应用 */
    private fun acquireMulticastLock() {
        if (multicastLock != null) {
            return
        }
        val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager ?: return
        multicastLock = wifi.createMulticastLock("anime-video-discovery").apply {
            setReferenceCounted(false)
            runCatching { acquire() }
        }
    }

    private fun releaseMulticastLock() {
        multicastLock?.let { runCatching { it.release() } }
        multicastLock = null
    }

    private fun postUi(block: () -> Unit) {
        runOnUiThread {
            if (!isFinishing && !isDestroyed) {
                block()
            }
        }
    }

    private fun matchWrap(top: Int = 0, height: Int = ViewGroup.LayoutParams.WRAP_CONTENT) =
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, height).apply {
            topMargin = dp(top)
        }

    // 注意：`height` 是像素值，要用 dp(48) 传进来，直接写 48 在 240dpi 上只有 32dp

    /** 发现结果里的候选项：整行可点，左对齐，像一条列表项而不是操作按钮 */
    private fun actionButton(text: CharSequence, onClick: () -> Unit): Button = Button(this).apply {
        this.text = text
        isAllCaps = false
        gravity = Gravity.CENTER_VERTICAL or Gravity.START
        setTextColor(color(R.color.shell_text))
        setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 14f)
        setPadding(dp(16), 0, dp(16), 0)
        minHeight = 0
        minimumHeight = 0
        minWidth = 0
        minimumWidth = 0
        stateListAnimator = null
        background = GradientDrawable().apply {
            cornerRadius = dp(10).toFloat()
            setColor(color(R.color.shell_surface))
            setStroke(dp(1), color(R.color.shell_stroke))
        }
        setOnClickListener { onClick() }
    }

    /**
     * 次要按钮（手动连接、继续连接）。
     *
     * 用实心面板 + 描边而不是「透明底 + 主题色描边」：描边空心的方块和下面的输入框
     * 长得几乎一样，用户会以为那是一块可填写的区域。
     */
    private fun secondaryButton(text: CharSequence, onClick: () -> Unit): Button = Button(this).apply {
        this.text = text
        isAllCaps = false
        setTextColor(color(R.color.shell_text))
        setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 15f)
        setPadding(dp(16), 0, dp(16), 0)
        minHeight = 0
        minimumHeight = 0
        minWidth = 0
        minimumWidth = 0
        stateListAnimator = null
        background = GradientDrawable().apply {
            cornerRadius = dp(12).toFloat()
            setColor(color(R.color.shell_surface))
            setStroke(dp(1), color(R.color.shell_stroke))
        }
        setOnClickListener { onClick() }
    }

    private fun primaryButton(text: CharSequence, onClick: () -> Unit): Button = Button(this).apply {
        this.text = text
        isAllCaps = false
        setTextColor(Color.WHITE)
        setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 15f)
        setPadding(dp(20), 0, dp(20), 0)
        minHeight = 0
        minimumHeight = 0
        minWidth = 0
        minimumWidth = 0
        stateListAnimator = null
        background = GradientDrawable().apply {
            cornerRadius = dp(12).toFloat()
            setColor(color(R.color.shell_accent))
        }
        setOnClickListener { onClick() }
    }

    companion object {
        /** 传入 true 表示「用户主动要求重新连接」，忽略本地已保存的配置 */
        const val EXTRA_RECONNECT = "reconnect"

        /** 主界面因 401/403 踢回来：token 已失效，需要重新配对 */
        const val EXTRA_PAIRING_EXPIRED = "pairingExpired"

        private const val DEFAULT_API_PORT = 47824
        private const val PAIRING_CODE_LENGTH = 6
    }
}
