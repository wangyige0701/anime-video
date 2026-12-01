package com.animevideo.shell

import org.json.JSONObject
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.net.URL
import java.security.SecureRandom
import java.security.cert.X509Certificate
import javax.net.ssl.HostnameVerifier
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLException
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager

class PairingException(message: String) : Exception(message)

/**
 * 配对请求。
 *
 * 只用 `HttpsURLConnection`，不引 OkHttp（约 0.8MB）：这里只有两个一次性请求，
 * 连接池、拦截器、HTTP/2 都用不上。
 *
 * **证书信任链是自己搭的**：`pinnedContext()` 只放行指纹等于配对时那一份的证书，
 * 因此主机名校验被关掉——地址是内网 IP，会随 DHCP 变化，而指纹不会。安全性来自
 * 指纹固定，不来自域名。
 */
object PairingClient {
    private const val TIMEOUT_MS = 8000

    /**
     * 只拿到 IP 时先握一次手，把服务器证书指纹取回来让用户确认（TOFU）。
     *
     * 这一步的 TrustManager 接受任何证书，因此**必须**紧跟一个「用户确认指纹」的
     * 界面，确认后的指纹才用于后续固定校验。仅用于首次连接。
     */
    fun probe(host: String, apiPort: Int): String {
        val capture = CaptureTrustManager()
        val context = SSLContext.getInstance("TLS").apply {
            init(null, arrayOf<TrustManager>(capture), SecureRandom())
        }
        val connection = open(host, apiPort, context)
        try {
            connection.requestMethod = "GET"
            connection.setRequestProperty("Accept", "application/json")
            // /pair/status 不校验 token，用它触发握手即可
            val status = connection.responseCode
            if (status >= 500) {
                throw PairingException("电脑返回了 $status")
            }
        } catch (error: PairingException) {
            throw error
        } catch (error: Exception) {
            throw PairingException(describe(error))
        } finally {
            connection.disconnect()
        }
        val certificate = capture.captured ?: throw PairingException("没有取到服务器证书")
        return CertTrust.fingerprint(certificate)
    }

    /** 提交配对码换长期 token；失败抛 [PairingException]，message 直接可展示 */
    fun pair(host: String, apiPort: Int, fingerprint: String, code: String): String {
        val connection = open(host, apiPort, CertTrust.pinnedContext(fingerprint))
        try {
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            connection.setRequestProperty("Accept", "application/json")
            val body = JSONObject().put("code", code).toString()
            connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }

            val status = connection.responseCode
            val text = readBody(connection, status)
            val json = runCatching { JSONObject(text) }.getOrNull()
                ?: throw PairingException("电脑返回了无法识别的响应（$status）")
            if (status !in 200..299 || !json.optBoolean("success")) {
                throw PairingException(json.optString("message").ifBlank { "配对失败（$status）" })
            }
            val token = json.optJSONObject("data")?.optString("token").orEmpty()
            if (token.isBlank()) {
                throw PairingException("配对成功但没有拿到 token")
            }
            return token
        } catch (error: PairingException) {
            throw error
        } catch (error: SSLException) {
            /*
             * 指纹不符不会走到这里：`CertTrust` 会先抛带「期望/实际指纹」的 CertificateException，
             * 被下面的分支兜住。能到这里说明握手本身没建立起来，最常见的是目标端口跑着明文 http
             * （开发态 3020/3021），所以文案要把这个可能说出来，别再让人以为是证书问题。
             */
            val reason = error.message?.takeIf { it.isNotBlank() } ?: "握手失败"
            throw PairingException("TLS 握手失败（$reason）：确认服务端以 https 启动，且该端口不是明文 http")
        } catch (error: Exception) {
            throw PairingException(describe(error))
        } finally {
            connection.disconnect()
        }
    }

    private fun open(host: String, apiPort: Int, context: SSLContext): HttpsURLConnection {
        val url = URL("https://$host:$apiPort/pair/status")
        val connection = url.openConnection() as HttpsURLConnection
        connection.sslSocketFactory = context.socketFactory
        // 见类注释：身份由指纹固定，地址会变，主机名校验在这里没有意义
        connection.hostnameVerifier = HostnameVerifier { _, _ -> true }
        connection.connectTimeout = TIMEOUT_MS
        connection.readTimeout = TIMEOUT_MS
        connection.instanceFollowRedirects = false
        connection.useCaches = false
        return connection
    }

    private fun readBody(connection: HttpURLConnection, status: Int): String {
        val stream = if (status in 200..299) connection.inputStream else connection.errorStream
        return stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
    }

    private fun describe(error: Exception): String = when (error) {
        is UnknownHostException -> "找不到这个地址，检查 IP 是否写错"
        is SocketTimeoutException -> "连接超时，确认手机与电脑在同一局域网"
        is ConnectException -> "电脑上的服务没有响应，确认服务已启动且端口未被防火墙拦下"
        else -> error.message ?: error.javaClass.simpleName
    }

    /** 首次探测用：记录服务器证书但不做校验，配合「用户确认指纹」使用 */
    private class CaptureTrustManager : X509TrustManager {
        var captured: X509Certificate? = null

        override fun checkClientTrusted(chain: Array<X509Certificate>?, authType: String?) = Unit

        override fun checkServerTrusted(chain: Array<X509Certificate>?, authType: String?) {
            chain?.firstOrNull()?.let { captured = it }
        }

        override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
    }
}
