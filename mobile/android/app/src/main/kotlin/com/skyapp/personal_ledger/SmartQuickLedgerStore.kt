package com.skyapp.personal_ledger

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

object SmartQuickLedgerStore {
    private const val PREFS_NAME = "smart_quick_ledger"
    internal const val DRAFTS_KEY = "drafts"
    private const val SOURCES_KEY = "enabled_sources"
    internal const val MAX_DRAFTS = 50

    private val defaultSources = setOf("wechat", "alipay", "bank")

    fun getDrafts(context: Context): JSONArray {
        val raw = prefs(context).getString(DRAFTS_KEY, "[]") ?: "[]"
        return runCatching { JSONArray(raw) }.getOrDefault(JSONArray())
    }

    fun addDraft(context: Context, draft: JSONObject) {
        val current = toObjectList(getDrafts(context))
        val nextList = mergeDraft(current, draft) { it.optString("notification_hash") }
        if (nextList === current) {
            return
        }
        prefs(context).edit().putString(DRAFTS_KEY, toJsonArray(nextList).toString()).apply()
    }

    fun dismissDraft(context: Context, id: String) {
        val current = toObjectList(getDrafts(context))
        val nextList = removeDraftById(current, id) { it.optString("id") }
        prefs(context).edit().putString(DRAFTS_KEY, toJsonArray(nextList).toString()).apply()
    }

    fun clearDrafts(context: Context) {
        clearDrafts(prefs(context))
    }

    internal fun clearDrafts(preferences: SharedPreferences) {
        preferences.edit().putString(DRAFTS_KEY, "[]").apply()
    }

    internal fun <T> mergeDraft(
        current: List<T>,
        draft: T,
        hashOf: (T) -> String,
    ): List<T> {
        val hash = hashOf(draft)
        if (hash.isBlank()) {
            return current
        }
        val next = ArrayList<T>(minOf(current.size + 1, MAX_DRAFTS))
        next.add(draft)
        for (item in current) {
            if (hashOf(item) == hash) {
                continue
            }
            if (next.size < MAX_DRAFTS) {
                next.add(item)
            }
        }
        return next
    }

    internal fun <T> removeDraftById(
        current: List<T>,
        id: String,
        idOf: (T) -> String,
    ): List<T> = current.filter { idOf(it) != id }

    private fun toObjectList(array: JSONArray): List<JSONObject> =
        buildList(array.length()) {
            for (index in 0 until array.length()) {
                array.optJSONObject(index)?.let(::add)
            }
        }

    private fun toJsonArray(items: List<JSONObject>): JSONArray =
        JSONArray().apply {
            items.forEach(::put)
        }

    fun getEnabledSources(context: Context): Set<String> =
        getEnabledSources(prefs(context))

    internal fun getEnabledSources(preferences: SharedPreferences): Set<String> =
        preferences.getStringSet(SOURCES_KEY, defaultSources) ?: defaultSources

    fun setEnabledSources(context: Context, sources: Set<String>) {
        setEnabledSources(prefs(context), sources)
    }

    internal fun setEnabledSources(preferences: SharedPreferences, sources: Set<String>) {
        preferences.edit().putStringSet(SOURCES_KEY, sources).apply()
    }

    private fun prefs(context: Context): SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
}
