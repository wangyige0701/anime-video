package com.animevideo.shell

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject

/**
 * 页面侧存储的原生落点。
 *
 * 表结构与索引都不用在这里写：页面启动时把 `schema-parser` 生成的 DDL 发过来，
 * 这份 DDL 与浏览器端共用同一份来源，改 schema 不会两边对不上。壳只负责
 * 「执行 SQL」和「把游标转成 JSON」。
 *
 * 约定与页面侧的 `NativeSqliteStorageEngine` 严格对应：
 * - `exec` 收 `{ statements: [{ sql, args }] }`，整批在一个事务里执行；
 * - `query` 收 `{ sql, args }`，返回 `{ rows: [{ 列名: 值 }] }`；
 * - 失败返回 `{ ok: false, message }`，不抛异常跨桥。
 */
class DatabaseBridge(context: Context) {

    private val helper = object : SQLiteOpenHelper(context.applicationContext, DATABASE_NAME, null, DATABASE_VERSION) {
        // 建表完全交给页面侧的 DDL，这里不做任何隐式结构
        override fun onCreate(db: SQLiteDatabase) = Unit
        override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit
    }

    fun exec(payload: String): String = guarded {
        val statements = JSONObject(payload).getJSONArray("statements")
        val database = helper.writableDatabase
        database.beginTransaction()
        try {
            for (index in 0 until statements.length()) {
                val statement = statements.getJSONObject(index)
                database.execSQL(statement.getString("sql"), writeArgs(statement.optJSONArray("args")))
            }
            database.setTransactionSuccessful()
        } finally {
            database.endTransaction()
        }
        JSONObject().put("ok", true).put("statements", statements.length()).toString()
    }

    fun query(payload: String): String = guarded {
        val request = JSONObject(payload)
        val cursor = helper.readableDatabase.rawQuery(request.getString("sql"), readArgs(request.optJSONArray("args")))
        val rows = JSONArray()
        cursor.use {
            while (it.moveToNext()) {
                rows.put(readRow(it))
            }
        }
        JSONObject().put("ok", true).put("rows", rows).toString()
    }

    /** 关闭数据库；应用退出前调用，避免 WAL 文件残留 */
    fun close() {
        runCatching { helper.close() }
    }

    private fun readRow(cursor: Cursor): JSONObject {
        val row = JSONObject()
        for (index in 0 until cursor.columnCount) {
            val value: Any = when (cursor.getType(index)) {
                Cursor.FIELD_TYPE_NULL -> JSONObject.NULL
                Cursor.FIELD_TYPE_INTEGER -> cursor.getLong(index)
                Cursor.FIELD_TYPE_FLOAT -> cursor.getDouble(index)
                else -> cursor.getString(index) ?: JSONObject.NULL
            }
            row.put(cursor.getColumnName(index), value)
        }
        return row
    }

    /**
     * 写语句的参数：保留 JSON 原生类型，让 SQLite 的列类型亲和性生效。
     *
     * 布尔转 1/0：SQLite 没有布尔类型，DDL 里 boolean 列是 INTEGER。
     */
    private fun writeArgs(args: JSONArray?): Array<Any?> {
        if (args == null || args.length() == 0) {
            return emptyArray()
        }
        return Array(args.length()) { index ->
            when (val value = args.opt(index)) {
                null, JSONObject.NULL -> null
                is Boolean -> if (value) 1 else 0
                is Int, is Long, is Double, is Float -> value
                else -> value.toString()
            }
        }
    }

    /**
     * 查询参数：`rawQuery` 只接受字符串数组。
     *
     * 现有查询都按 TEXT 主键过滤，把数字转成字符串不会破坏比较；null 退化成空串
     * （主键不会是 null，出现只说明调用方拼错了参数，按查不到处理比崩溃好）。
     */
    private fun readArgs(args: JSONArray?): Array<String> {
        if (args == null || args.length() == 0) {
            return emptyArray()
        }
        return Array(args.length()) { index -> args.opt(index)?.toString() ?: "" }
    }

    private inline fun guarded(block: () -> String): String = try {
        block()
    } catch (error: Exception) {
        JSONObject()
            .put("ok", false)
            .put("message", error.message ?: error.javaClass.simpleName)
            .toString()
    }

    private companion object {
        const val DATABASE_NAME = "anime-video.db"
        const val DATABASE_VERSION = 1
    }
}
