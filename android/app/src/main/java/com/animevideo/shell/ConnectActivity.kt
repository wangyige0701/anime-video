package com.animevideo.shell

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.wifi.WifiManager
import android.os.Bundle
import android.text.InputFilter
import android.text.InputType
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

    private var target: ServerConfig? = null
    private var busy = false
    private var multicastLock: WifiManager.MulticastLock? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val force = intent.getBooleanExtra(EXTRA_RECONNECT, false)
        if (!force) {
            // 已经配对过就直接进主界面，连接页只在必要时出现
            DeviceStore.loadConfig(this)?.let {
                openPlayer()
                return
            }
        }
        setContentView(buildContentView())
    }

    override fun onDestroy() {
        releaseMulticastLock()
        super.onDestroy()
    }

    private fun buildContentView(): View {
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            isVerticalScrollBarEnabled = false
            setBackgroundColor(color(R.color.shell_background))
            // 键盘弹出时把聚焦的输入框滚进可视区，配页下方还有按钮要露出来
            isScrollbarFadingEnabled = true
        }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(36), dp(20), dp(40))
        }
        scroll.addView(root)

        root.addView(header(), matchWrap())

        discoverButton = outlineButton(getString(R.string.discover_button)) { startDiscovery() }
        root.addView(discoverButton, matchWrap(top = 24, height = 48))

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
            primaryButton(getString(R.string.manual_button)) { connectManually() },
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
        }
        group.addView(pairingCode, matchWrap(top = 16))

        pairingButton = primaryButton(getString(R.string.pair_button)) { submitPairing() }
        group.addView(pairingButton, matchWrap(top = 14, height = 48))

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
        setStatus("")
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
            setStatus(getString(R.string.discover_empty))
            return
        }
        for (server in found) {
            val announcement = server.announcement
            val title = "${announcement.name} · ${server.address}:${announcement.webPort}"
            resultsContainer.addView(actionButton(title) { chooseServer(server) }, matchWrap(top = 8))
        }
    }

    private fun chooseServer(server: DiscoveredServer) {
        val announcement = server.announcement
        val fingerprint = announcement.fingerprint
        if (fingerprint != null) {
            showPairing(
                ServerConfig(
                    name = announcement.name,
                    host = server.address,
                    webPort = announcement.webPort,
                    apiPort = announcement.apiPort,
                    fingerprint = fingerprint,
                ),
            )
            return
        }
        // 广播里没有指纹（服务端还没签发证书）：握手一次把证书取回来再让用户确认
        probeAndPrepare(server.address, announcement.apiPort, announcement.name, announcement.webPort)
    }

    private fun connectManually() {
        val input = manualInput.text?.toString()?.trim().orEmpty()
        if (input.isEmpty()) {
            setStatus("请先填写电脑的 IP 地址", error = true)
            return
        }
        val host = input.substringBefore(':').trim()
        val apiPort = input.substringAfter(':', "").toIntOrNull() ?: DEFAULT_API_PORT
        // 只给了 IP 时按默认端口推断：两个端口连号，web = api - 1
        probeAndPrepare(host, apiPort, "anime-video", apiPort - 1)
    }

    private fun probeAndPrepare(host: String, apiPort: Int, name: String, webPort: Int) {
        if (busy) {
            return
        }
        busy = true
        setStatus(getString(R.string.loading))
        Thread {
            val result = runCatching { PairingClient.probe(host, apiPort) }
            postUi {
                busy = false
                result.onSuccess { fingerprint ->
                    showPairing(ServerConfig(name, host, webPort, apiPort, fingerprint))
                }.onFailure { error ->
                    setStatus("连接失败：${error.message ?: "未知错误"}", error = true)
                }
            }
        }.start()
    }

    private fun showPairing(config: ServerConfig) {
        target = config
        resultsContainer.removeAllViews()
        pairingGroup.visibility = View.VISIBLE
        // 端口分行写：连错端口是最常见的失败原因，把 Web 与接口两个端口都摊开
        pairingTarget.text = "目标：${config.host}\nWeb ${config.webPort} · 接口 ${config.apiPort}"
        pairingFingerprint.text = config.fingerprint
        pairingFingerprint.maxLines = 1
        pairingFingerprint.ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
        pairingCode.text?.clear()
        setStatus("")
        pairingCode.requestFocus()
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
            val result = runCatching { PairingClient.pair(config.host, config.apiPort, config.fingerprint, code) }
            postUi {
                busy = false
                pairingButton.isEnabled = true
                result.onSuccess { token ->
                    DeviceStore.save(this, config, token)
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
     * 描边按钮（次要操作）。
     *
     * 「搜索局域网服务」原来和列表项同一个灰底样式，看起来像一块只读区域，
     * 换成主题色描边 + 主题色文字，明确「这个能点」，又不与主按钮抢红色。
     */
    private fun outlineButton(text: CharSequence, onClick: () -> Unit): Button = Button(this).apply {
        this.text = text
        isAllCaps = false
        setTextColor(color(R.color.shell_accent))
        setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 15f)
        setPadding(dp(16), 0, dp(16), 0)
        minHeight = 0
        minimumHeight = 0
        minWidth = 0
        minimumWidth = 0
        stateListAnimator = null
        background = GradientDrawable().apply {
            cornerRadius = dp(12).toFloat()
            setColor(Color.TRANSPARENT)
            setStroke(dp(1), color(R.color.shell_accent))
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

        private const val DEFAULT_API_PORT = 47824
        private const val PAIRING_CODE_LENGTH = 6
    }
}
