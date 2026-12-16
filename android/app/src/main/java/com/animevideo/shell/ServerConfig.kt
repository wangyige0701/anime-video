package com.animevideo.shell

import android.content.Context

/**
 * 已连接的服务端。
 *
 * `fingerprint` 是服务器证书的 SHA-256（冒号分隔大写），来自发现广播或首次
 * 握手时的 TOFU 确认。它是客户端唯一的身份依据——地址会变，证书指纹不变。
 */
data class ServerConfig(
    val name: String,
    val host: String,
    val webPort: Int,
    val apiPort: Int,
    val fingerprint: String,
    /**
     * 是否走 https。
     *
     * 只有 **debug 构建** 连开发态 http 服务时才可能为 false：发布包在
     * `ConnectActivity` 里强制回 true，明文通路由 `src/debug` 的网络安全配置放开，
     * 发布包里那两项都不存在。
     */
    val secure: Boolean = true,
) {
    private val scheme: String get() = if (secure) "https" else "http"

    val webUrl: String get() = "$scheme://$host:$webPort/"

    /** cookie 按 origin 写入，端口不参与 cookie 作用域，因此页面与接口共用一份 */
    val apiOrigin: String get() = "$scheme://$host:$apiPort"
}

/**
 * 本地持久化。
 *
 * 配置字段明文存（不是秘密），token 用 Keystore 加密后存。不存「已配对」标记位：
 * token 能被解密并且非空，就是已配对。
 */
object DeviceStore {
    private const val PREFS = "anime-video-shell"
    private const val KEY_NAME = "server.name"
    private const val KEY_HOST = "server.host"
    private const val KEY_WEB_PORT = "server.webPort"
    private const val KEY_API_PORT = "server.apiPort"
    private const val KEY_FINGERPRINT = "server.fingerprint"
    private const val KEY_SECURE = "server.secure"
    private const val KEY_TOKEN = "pairing.token"

    /**
     * 保存配对结果；token 加密失败或落盘失败时返回 false，调用方不能当作已配对继续。
     *
     * 必须用 `commit()` 同步落盘而不是 `apply()`：保存后立刻进入主界面，如果进程在
     * 异步写盘完成前被回收，下次启动就会变成「配置在、token 没了」，又要重新配对。
     */
    fun save(context: Context, config: ServerConfig, token: String): Boolean {
        val encrypted = TokenCipher.encrypt(token) ?: return false
        val prefs = prefs(context)
        return prefs.edit()
            .putString(KEY_NAME, config.name)
            .putString(KEY_HOST, config.host)
            .putInt(KEY_WEB_PORT, config.webPort)
            .putInt(KEY_API_PORT, config.apiPort)
            .putString(KEY_FINGERPRINT, config.fingerprint)
            .putBoolean(KEY_SECURE, config.secure)
            .putString(KEY_TOKEN, encrypted)
            .commit()
    }

    /**
     * 仅更新 token（网页内重新配对成功后由桥调用）。
     *
     * 配置保持不变：页面就是从当前已保存的服务端地址加载的。没有配置时拒绝，
     * 避免存下一份无法使用的 token；同样同步提交。
     */
    fun updateToken(context: Context, token: String): Boolean {
        if (loadConfig(context) == null) {
            return false
        }
        val encrypted = TokenCipher.encrypt(token) ?: return false
        return prefs(context).edit().putString(KEY_TOKEN, encrypted).commit()
    }

    fun loadConfig(context: Context): ServerConfig? {
        val prefs = prefs(context)
        val host = prefs.getString(KEY_HOST, null) ?: return null
        val fingerprint = prefs.getString(KEY_FINGERPRINT, null) ?: return null
        return ServerConfig(
            name = prefs.getString(KEY_NAME, "anime-video") ?: "anime-video",
            host = host,
            webPort = prefs.getInt(KEY_WEB_PORT, 47823),
            apiPort = prefs.getInt(KEY_API_PORT, 47824),
            fingerprint = fingerprint,
            // 老版本没有这个键，默认 true：升级上来的用户一定还是 https
            secure = prefs.getBoolean(KEY_SECURE, true),
        )
    }

    fun loadToken(context: Context): String? {
        val encrypted = prefs(context).getString(KEY_TOKEN, null) ?: return null
        return TokenCipher.decrypt(encrypted)?.takeIf { it.isNotBlank() }
    }

    /** 换电脑、换 CA、token 失效时使用；配置一起清掉，下次会重新走发现与配对 */
    fun clear(context: Context) {
        prefs(context).edit().clear().apply()
    }

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}
