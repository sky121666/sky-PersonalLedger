package com.skyapp.personal_ledger

import android.content.SharedPreferences
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory

class SmartQuickLedgerStoreTest {
    private data class DraftEntry(val id: String, val notificationHash: String)

    private class MemorySharedPreferences : SharedPreferences {
        private val data = mutableMapOf<String, Any?>()

        override fun getAll(): MutableMap<String, *> = data.toMutableMap()

        override fun getString(key: String?, defValue: String?): String? =
            (data[key] as? String) ?: defValue

        @Suppress("UNCHECKED_CAST")
        override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? =
            (data[key] as? Set<String>)?.toMutableSet() ?: defValues

        override fun getInt(key: String?, defValue: Int): Int = (data[key] as? Int) ?: defValue
        override fun getLong(key: String?, defValue: Long): Long = (data[key] as? Long) ?: defValue
        override fun getFloat(key: String?, defValue: Float): Float = (data[key] as? Float) ?: defValue
        override fun getBoolean(key: String?, defValue: Boolean): Boolean =
            (data[key] as? Boolean) ?: defValue

        override fun contains(key: String?): Boolean = data.containsKey(key)

        override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
            private val pending = mutableMapOf<String, Any?>()
            private var clearAll = false

            override fun putString(key: String?, value: String?): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = value
            }

            override fun putStringSet(key: String?, values: MutableSet<String>?): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = values?.toSet()
            }

            override fun putInt(key: String?, value: Int): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = value
            }

            override fun putLong(key: String?, value: Long): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = value
            }

            override fun putFloat(key: String?, value: Float): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = value
            }

            override fun putBoolean(key: String?, value: Boolean): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = value
            }

            override fun remove(key: String?): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = null
            }

            override fun clear(): SharedPreferences.Editor = apply {
                clearAll = true
            }

            override fun commit(): Boolean {
                apply()
                return true
            }

            override fun apply() {
                if (clearAll) {
                    data.clear()
                }
                for ((key, value) in pending) {
                    if (value == null) data.remove(key) else data[key] = value
                }
            }
        }

        override fun registerOnSharedPreferenceChangeListener(
            listener: SharedPreferences.OnSharedPreferenceChangeListener?,
        ) = Unit

        override fun unregisterOnSharedPreferenceChangeListener(
            listener: SharedPreferences.OnSharedPreferenceChangeListener?,
        ) = Unit
    }

    private fun appMainDir(): File {
        var dir: File? = File(System.getProperty("user.dir") ?: ".").absoluteFile
        while (dir != null) {
            val direct = File(dir, "src/main/AndroidManifest.xml")
            if (direct.isFile) return File(dir, "src/main")
            val fromAndroid = File(dir, "app/src/main/AndroidManifest.xml")
            if (fromAndroid.isFile) return File(dir, "app/src/main")
            val fromRepo = File(dir, "mobile/android/app/src/main/AndroidManifest.xml")
            if (fromRepo.isFile) return File(dir, "mobile/android/app/src/main")
            dir = dir.parentFile
        }
        error("Could not locate mobile/android/app/src/main")
    }

    private fun parseXml(file: File): Element {
        val factory = DocumentBuilderFactory.newInstance().apply {
            isNamespaceAware = true
        }
        return factory.newDocumentBuilder().parse(file).documentElement
    }

    @Test
    fun androidManifestDisablesBackupAndPinsBackupExclusionRules() {
        val mainDir = appMainDir()
        val manifest = parseXml(File(mainDir, "AndroidManifest.xml"))
        val app = manifest.getElementsByTagName("application").item(0) as Element
        val androidNs = "http://schemas.android.com/apk/res/android"
        assertEquals("false", app.getAttributeNS(androidNs, "allowBackup"))
        assertEquals("@xml/backup_rules", app.getAttributeNS(androidNs, "fullBackupContent"))
        assertEquals("@xml/data_extraction_rules", app.getAttributeNS(androidNs, "dataExtractionRules"))
    }

    @Test
    fun backupAndDataExtractionRulesExcludeSmartQuickLedgerPrefs() {
        val mainDir = appMainDir()

        val fullBackup = parseXml(File(mainDir, "res/xml/backup_rules.xml"))
        val fullExcludes = fullBackup.getElementsByTagName("exclude")
        assertTrue(fullExcludes.length > 0)
        val hasFullExclude = (0 until fullExcludes.length).any { idx ->
            val el = fullExcludes.item(idx) as Element
            el.getAttribute("domain") == "sharedpref" && el.getAttribute("path") == "smart_quick_ledger.xml"
        }
        assertTrue(hasFullExclude)

        val extraction = parseXml(File(mainDir, "res/xml/data_extraction_rules.xml"))
        for (sectionName in listOf("cloud-backup", "device-transfer")) {
            val section = extraction.getElementsByTagName(sectionName).item(0) as Element
            val excludes = section.getElementsByTagName("exclude")
            val matched = (0 until excludes.length).any { idx ->
                val el = excludes.item(idx) as Element
                el.getAttribute("domain") == "sharedpref" && el.getAttribute("path") == "smart_quick_ledger.xml"
            }
            assertTrue("Missing sharedpref exclude in $sectionName", matched)
        }
    }

    @Test
    fun mergeDraftDeduplicatesByHashPromotesLatestAndCapsAt50() {
        val initial = (1..55).map { idx ->
            DraftEntry(id = "id-$idx", notificationHash = "hash-$idx")
        }
        val blankIgnored = SmartQuickLedgerStore.mergeDraft(
            initial,
            DraftEntry(id = "blank", notificationHash = "   "),
            DraftEntry::notificationHash,
        )
        assertSame(initial, blankIgnored)

        var current = emptyList<DraftEntry>()
        for (item in initial) {
            current = SmartQuickLedgerStore.mergeDraft(current, item, DraftEntry::notificationHash)
        }
        assertEquals(SmartQuickLedgerStore.MAX_DRAFTS, current.size)
        assertEquals("id-55", current.first().id)
        assertEquals("id-6", current.last().id)

        val updatedDuplicate = SmartQuickLedgerStore.mergeDraft(
            current,
            DraftEntry(id = "id-dup-new", notificationHash = "hash-10"),
            DraftEntry::notificationHash,
        )
        assertEquals(SmartQuickLedgerStore.MAX_DRAFTS, updatedDuplicate.size)
        assertEquals("id-dup-new", updatedDuplicate.first().id)
        assertEquals(1, updatedDuplicate.count { it.notificationHash == "hash-10" })
    }

    @Test
    fun dismissAndClearDraftsRemoveExpectedEntries() {
        val items = listOf(
            DraftEntry("d1", "h1"),
            DraftEntry("d2", "h2"),
            DraftEntry("d3", "h3"),
        )
        val remaining = SmartQuickLedgerStore.removeDraftById(items, "d2", DraftEntry::id)
        assertEquals(listOf(DraftEntry("d1", "h1"), DraftEntry("d3", "h3")), remaining)

        val prefs = MemorySharedPreferences()
        prefs.edit().putString(SmartQuickLedgerStore.DRAFTS_KEY, "[{\"id\":\"d1\"}]").apply()
        SmartQuickLedgerStore.clearDrafts(prefs)
        assertEquals("[]", prefs.getString(SmartQuickLedgerStore.DRAFTS_KEY, null))
    }
}
