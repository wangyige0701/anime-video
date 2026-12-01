package com.animevideo.shell

import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.widget.TextView
import androidx.core.content.ContextCompat

/**
 * 极简 UI 工具。
 *
 * 壳只用一个连接页，引 AppCompat 或 Material 只为几个控件并不划算（组件库
 * 会给包体加 0.5–1MB），所以界面用系统控件 + 代码搭建，样式在这里集中。
 */

internal fun Context.dp(value: Int): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()

internal fun Context.color(id: Int): Int = ContextCompat.getColor(this, id)

internal fun Context.label(
    text: CharSequence,
    sizeSp: Float,
    textColor: Int,
    bold: Boolean = false,
): TextView = TextView(this).apply {
    this.text = text
    setTextColor(textColor)
    setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
    if (bold) {
        typeface = Typeface.DEFAULT_BOLD
    }
    setLineSpacing(0f, 1.25f)
}

/** 卡片底：深色面板 + 1dp 描边，与网页端的暗色主题对齐 */
internal fun Context.cardBackground(): GradientDrawable = GradientDrawable().apply {
    cornerRadius = dp(14).toFloat()
    setColor(color(R.color.shell_surface))
    setStroke(dp(1), color(R.color.shell_stroke))
}

/**
 * 输入框底。
 *
 * `EditText` 的默认背景是 Material 下划线，和卡片、按钮的圆角风格不一致；
 * 统一成圆角面板后，输入区在视觉上才是一块「可填写的地方」。
 */
internal fun Context.fieldBackground(): GradientDrawable = GradientDrawable().apply {
    cornerRadius = dp(12).toFloat()
    setColor(color(R.color.shell_surface))
    setStroke(dp(1), color(R.color.shell_stroke))
}
