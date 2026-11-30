package com.animevideo.shell

import android.net.http.SslCertificate
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager

/**
 * 证书身份。
 *
 * 内网服务用自建 CA 签发，安卓系统不信任它，壳也不把 CA 打进包里：身份靠
 * 证书指纹固定（fingerprint pinning）。指纹是**服务器证书**的 SHA-256，
 * 与发现广播给的是同一个值；和 Windows 证书存储用的 SHA-1 指纹不是一回事。
 */
object CertTrust {

    fun fingerprint(certificate: X509Certificate): String =
        MessageDigest.getInstance("SHA-256")
            .digest(certificate.encoded)
            .joinToString(":") { byte -> "%02X".format(byte.toInt() and 0xFF) }

    /** WebView 的 SSL 错误里带的是 SslCertificate，转成指纹用于比对 */
    fun fingerprintOf(certificate: SslCertificate?): String? {
        val x509 = certificate?.x509Certificate ?: return null
        return runCatching { fingerprint(x509) }.getOrNull()
    }

    fun matches(expected: String, actual: String) = expected.equals(actual, ignoreCase = true)

    /** 只信任指纹等于 [pinned] 的服务器；其它证书（包括系统信任的）一律拒绝 */
    fun pinnedContext(pinned: String): SSLContext = SSLContext.getInstance("TLS").apply {
        init(null, arrayOf<TrustManager>(PinnedTrustManager(pinned)), SecureRandom())
    }

    private class PinnedTrustManager(private val pinned: String) : X509TrustManager {
        override fun checkClientTrusted(chain: Array<X509Certificate>?, authType: String?) = Unit

        override fun checkServerTrusted(chain: Array<X509Certificate>?, authType: String?) {
            val leaf = chain?.firstOrNull() ?: throw CertificateException("服务器没有提供证书")
            val actual = fingerprint(leaf)
            if (!matches(pinned, actual)) {
                throw CertificateException("证书指纹不匹配：期望 $pinned，实际 $actual")
            }
        }

        override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
    }
}
