package com.animevideo.shell

import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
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
     * 截图：写入剪贴板，能写相册就顺带存一份。
     *
     * API 29 以下写相册要 WRITE_EXTERNAL_STORAGE 运行时权限，为了不让壳在截图时
     * 弹权限框，低版本只写剪贴板——剪贴板本来就是页面要的结果。
     */
    @JavascriptInterface
    fun saveImage(base64: String): String {
        if (activity.isFinishing || activity.isDestroyed) {
            return fail("页面已经关闭")
        }
        val encoded = base64.substringAfterLast(',')
        val bytes = runCatching { Base64.decode(encoded, Base64.DEFAULT) }.getOrNull()
            ?: return fail("截图数据无法解码")
        val bitmap = runCatching { BitmapFactory.decodeByteArray(bytes, 0, bytes.size) }.getOrNull()
            ?: return fail("截图数据不是有效图片")

        val clipboard = activity.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            ?: return fail("系统剪贴板不可用")
        clipboard.setPrimaryClip(ClipData.newBitmap("anime-video", bitmap))

        val saved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            runCatching { saveToGallery(bitmap) }.getOrDefault(false)
        } else {
            false
        }
        return JSONObject().put("ok", true).put("gallery", saved).toString()
    }

    @JavascriptInterface
    fun dbExec(payload: String): String = database.exec(payload)

    @JavascriptInterface
    fun dbQuery(payload: String): String = database.query(payload)

    @RequiresApi(Build.VERSION_CODES.Q)
    private fun saveToGallery(bitmap: Bitmap): Boolean {
        val resolver = activity.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, "anime-video-${System.currentTimeMillis()}.png")
            put(MediaStore.Images.Media.MIME_TYPE, "image/png")
            put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/Anime Video")
            put(MediaStore.Images.Media.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: return false
        resolver.openOutputStream(uri)?.use { stream ->
            if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream)) {
                return false
            }
        } ?: return false

        values.clear()
        values.put(MediaStore.Images.Media.IS_PENDING, 0)
        resolver.update(uri, values, null, null)
        return true
    }

    private fun ok() = JSONObject().put("ok", true).toString()

    private fun fail(message: String) = JSONObject().put("ok", false).put("message", message).toString()
}
