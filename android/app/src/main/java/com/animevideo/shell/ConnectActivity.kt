package com.animevideo.shell

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.wifi.WifiManager
import android.os.Bundle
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
            setBackgroundColor(color(R.color.shell_background))
        }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(48), dp(24), dp(32))
        }
        scroll.addView(root)

        root.addView(header(), matchWrap())

        discoverButton = actionButton(getString(R.string.discover_button)) { startDiscovery() }
        root.addView(discoverButton, matchWrap())

        resultsContainer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(resultsContainer, matchWrap(top = 12))

        root.addView(sectionTitle(getString(R.string.manual_title)), matchWrap(top = 28))

        val manualRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        manualInput = EditText(this).apply {
            hint = getString(R.string.manual_hint)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setSingleLine()
            setTextColor(color(R.color.shell_text))
            setHintTextColor(color(R.color.shell_muted))
        }
        manualRow.addView(
            manualInput,
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(12) },
        )
        manualRow.addView(actionButton(getString(R.string.manual_button)) { connectManually() })
        root.addView(manualRow, matchWrap(top = 12))

        statusView = label("", 13f, color(R.color.shell_muted)).apply {
            setPadding(0, dp(16), 0, 0)
        }
        root.addView(statusView, matchWrap())

        pairingGroup = buildPairingGroup()
        root.addView(pairingGroup, matchWrap(top = 20))

        return scroll
    }

    private fun header(): View {
        // 本方法不是 Context 扩展，样式函数必须显式指定 receiver
        val container = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        container.addView(
            label(getString(R.string.connect_title), 24f, color(R.color.shell_text), bold = true),
        )
        container.addView(
            label(getString(R.string.connect_subtitle), 13f, color(R.color.shell_muted)).apply {
                setPadding(0, dp(10), 0, dp(24))
            },
        )
        return container
    }

    /** 分区小标题：比正文小一号、用弱化色，避免和标题抢层级 */
    private fun sectionTitle(text: CharSequence): TextView = label(text, 13f, color(R.color.shell_muted), bold = true)

    private fun buildPairingGroup(): LinearLayout {
        val group = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            background = cardBackground()
            setPadding(dp(16), dp(16), dp(16), dp(16))
        }
        group.addView(label(getString(R.string.pair_title), 15f, color(R.color.shell_text), bold = true))

        pairingTarget = label("", 13f, color(R.color.shell_text)).apply { setPadding(0, dp(10), 0, 0) }
        group.addView(pairingTarget, matchWrap())

        pairingFingerprint = label("", 11f, color(R.color.shell_muted)).apply {
            typeface = android.graphics.Typeface.MONOSPACE
            setPadding(0, dp(6), 0, 0)
        }
        group.addView(pairingFingerprint, matchWrap())

        group.addView(
            label(getString(R.string.pair_fingerprint_hint), 11f, color(R.color.shell_muted)).apply {
                setPadding(0, dp(8), 0, 0)
            },
            matchWrap(),
        )

        pairingCode = EditText(this).apply {
            hint = getString(R.string.pair_hint)
            inputType = InputType.TYPE_CLASS_NUMBER
            setSingleLine()
            setTextColor(color(R.color.shell_text))
            setHintTextColor(color(R.color.shell_muted))
            setPadding(0, dp(20), 0, 0)
        }
        group.addView(pairingCode, matchWrap())

        pairingButton = primaryButton(getString(R.string.pair_button)) { submitPairing() }
        group.addView(pairingButton, matchWrap(top = 16))
        return group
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
            setStatus("请先填写电脑的 IP 地址")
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
                    setStatus("连接失败：${error.message ?: "未知错误"}")
                }
            }
        }.start()
    }

    private fun showPairing(config: ServerConfig) {
        target = config
        resultsContainer.removeAllViews()
        pairingGroup.visibility = View.VISIBLE
        pairingTarget.text = "目标：${config.host}:${config.webPort}"
        pairingFingerprint.text = config.fingerprint
        pairingCode.text?.clear()
        setStatus("")
        pairingCode.requestFocus()
    }

    private fun submitPairing() {
        val config = target ?: return
        val code = pairingCode.text?.toString()?.trim().orEmpty()
        if (code.length != PAIRING_CODE_LENGTH || code.any { !it.isDigit() }) {
            setStatus("配对码是 $PAIRING_CODE_LENGTH 位数字")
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
                    setStatus(error.message ?: "配对失败")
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

    private fun setStatus(text: String) {
        statusView.text = text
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

    private fun matchWrap(top: Int = 0) =
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(top)
        }

    private fun actionButton(text: CharSequence, onClick: () -> Unit): Button = Button(this).apply {
        this.text = text
        isAllCaps = false
        setTextColor(color(R.color.shell_text))
        setPadding(dp(16), dp(12), dp(16), dp(12))
        background = GradientDrawable().apply {
            cornerRadius = dp(10).toFloat()
            setColor(color(R.color.shell_surface))
            setStroke(dp(1), color(R.color.shell_stroke))
        }
        setOnClickListener { onClick() }
    }

    private fun primaryButton(text: CharSequence, onClick: () -> Unit): Button = Button(this).apply {
        this.text = text
        isAllCaps = false
        setTextColor(Color.WHITE)
        setPadding(dp(16), dp(12), dp(16), dp(12))
        background = GradientDrawable().apply {
            cornerRadius = dp(10).toFloat()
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
