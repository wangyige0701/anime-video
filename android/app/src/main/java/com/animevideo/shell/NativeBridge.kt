package com.animevideo.shell

import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import androidx.annotation.RequiresApi
import org.json.JSONObject

/**
 * 暴露给页面的原生能力，挂在 `window.__APP_NATIVE__`。
 *
 * 三条约定：
 * - 方法一律同步返回 JSON 字符串，错误也走 `{ ok: false, message }`：跨桥抛出的
 *   Java 异常在 JS 侧只剩一段看不懂的文字，排查成本太高。
 * - 方法必须扁平（`dbExec` 而不是 `database.exec`）：`addJavascriptInterface` 只
 *   暴露带注解的方法，返回对象拿不到。
 * - 每个方法在页面侧都有浏览器回退，这里失败只降级不致命。
 */
class NativeBridge(
    private val activity: MainActivity,
    private val database: DatabaseBridge,
) {

    @JavascriptInterface
    fun platform() = "android"

    @JavascriptInterface
    fun appVersion(): String = BuildConfig.VERSION_NAME

    /**
     * 屏幕常亮。
     *
     * 页面在播放开始时打开、暂停或卸载时关闭。切到原生而不是页面里的 Wake Lock：
     * 部分 ROM 会把 WebView 的屏幕唤醒锁按省电策略直接忽略。
     */
    @JavascriptInterface
    fun keepScreenOn(enabled: Boolean): String {
        activity.keepScreenOnFromPage(enabled)
        return ok()
    }

    /**
     * 截图：写入相册并把该图片放进剪贴板。
     *
     * `ClipData` 没有直接塞 Bitmap 的构造方法，剪贴板里放的是 MediaStore 的 Uri——
     * 粘贴到聊天框里表现就是一张图。API 29 以下写 MediaStore 需要
     * WRITE_EXTERNAL_STORAGE 运行时权限，为了不在截图时弹权限框，低版本直接返回失败，
     * 由页面回退到 `navigator.clipboard`。
     */
    @JavascriptInterface
    fun saveImage(base64: String): String {
        if (activity.isFinishing || activity.isDestroyed) {
            return fail("页面已经关闭")
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return fail("系统版本过低，截图需要 Android 10 及以上")
        }
        val encoded = base64.substringAfterLast(',')
        val bytes = runCatching { Base64.decode(encoded, Base64.DEFAULT) }.getOrNull()
            ?: return fail("截图数据无法解码")
        val bitmap = runCatching { BitmapFactory.decodeByteArray(bytes, 0, bytes.size) }.getOrNull()
            ?: return fail("截图数据不是有效图片")

        val uri = runCatching { saveToGallery(bitmap) }.getOrNull()
            ?: return fail("截图写入相册失败")
        val clipboard = activity.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            ?: return fail("系统剪贴板不可用")
        clipboard.setPrimaryClip(ClipData.newUri(activity.contentResolver, "anime-video", uri))
        return JSONObject().put("ok", true).put("uri", uri.toString()).toString()
    }

    @JavascriptInterface
    fun dbExec(payload: String): String = database.exec(payload)

    @JavascriptInterface
    fun dbQuery(payload: String): String = database.query(payload)

    /**
     * 网页内重新配对成功后回写 token。
     *
     * 网页配对只更新了 WebView cookie，壳自己的加密存储还留着旧 token；不同步的话
     * 下次启动会用旧 token 覆盖 cookie，又回到配对页。
     */
    @JavascriptInterface
    fun updateToken(token: String): String =
        if (activity.updateTokenFromPage(token)) ok() else fail("无法保存配对凭据")

    /** 打开连接页切换服务端 / 重新配对 */
    @JavascriptInterface
    fun openConnect(): String =
        if (activity.openConnectFromPage()) ok() else fail("页面已经关闭")

    /** 当前保存的服务端信息，供设置页「连接」展示 */
    @JavascriptInterface
    fun serverInfo(): String {
        val info = activity.currentServerInfo() ?: return fail("还没有保存服务端配置")
        return JSONObject()
            .put("ok", true)
            .put("host", info.host)
            .put("webPort", info.webPort)
            .put("apiPort", info.apiPort)
            .put("secure", info.secure)
            .toString()
    }

    /**
     * 读当前亮度（0..1）。
     *
     * 页面左半屏上下滑用它做起点；没改过亮度时给系统亮度，避免第一次滑动把画面压黑。
     */
    @JavascriptInterface
    fun getBrightness(): String = JSONObject()
        .put("ok", true)
        .put("value", activity.currentBrightness())
        .toString()

    /**
     * 设置窗口亮度；负数表示交还系统。
     *
     * 只影响当前窗口，不写系统设置，因此不需要任何权限。
     */
    @JavascriptInterface
    fun setBrightness(value: Double): String {
        activity.setBrightnessFromPage(value)
        return ok()
    }

    /**
     * 状态栏底色跟随页面主题。
     *
     * 参数是 `#RRGGBB`。主题在页面里可切换，壳不知道用户选的是哪个配色，
     * 所以颜色由页面算好再送进来；页面样式没加载时不会调用，壳保留主题默认值。
     */
    @JavascriptInterface
    fun setStatusBarColor(color: String): String =
        if (activity.setStatusBarColorFromPage(color)) ok() else fail("无法解析状态栏颜色")

    @RequiresApi(Build.VERSION_CODES.Q)
    private fun saveToGallery(bitmap: Bitmap): Uri? {
        val resolver = activity.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, "anime-video-${System.currentTimeMillis()}.png")
            put(MediaStore.Images.Media.MIME_TYPE, "image/png")
            put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/Anime Video")
            put(MediaStore.Images.Media.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: return null
        val written = resolver.openOutputStream(uri)?.use { stream ->
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream)
        } ?: false
        if (!written) {
            // 写失败要删掉半截的条目，否则相册里会留一张打不开的图
            runCatching { resolver.delete(uri, null, null) }
            return null
        }

        values.clear()
        values.put(MediaStore.Images.Media.IS_PENDING, 0)
        resolver.update(uri, values, null, null)
        return uri
    }

    private fun ok() = JSONObject().put("ok", true).toString()

    private fun fail(message: String) = JSONObject().put("ok", false).put("message", message).toString()
}
