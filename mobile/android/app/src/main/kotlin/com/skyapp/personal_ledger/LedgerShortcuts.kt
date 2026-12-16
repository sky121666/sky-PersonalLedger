package com.skyapp.personal_ledger

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel
import java.util.concurrent.Future
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

internal class LedgerShortcuts(messenger: BinaryMessenger) {
    private val shortcuts = MethodChannel(messenger, "personal_ledger/shortcuts")
    private val receipts = MethodChannel(messenger, "personal_ledger/shared_receipt")
    private val handler = Handler(Looper.getMainLooper())
    private var ready = false
    private var resumed = false
    private var pending: String? = null
    private var image: ByteArray? = null
    private var job: Future<*>? = null
    private var id = 0L
    private var deadline = 0L
    private var lastDelivery = -1000L
    private val expiry = Runnable { reset() }

    init {
        shortcuts.setMethodCallHandler { call, result ->
            if (call.method == "ready") {
                ready = true
                result.success(null)
                deliver()
            } else result.notImplemented()
        }
        receipts.setMethodCallHandler { call, result ->
            when (call.method) {
                "takeImage" -> {
                    val bytes = image?.takeIf { resumed && pending == null && valid() }
                    if (bytes != null) reset()
                    result.success(bytes)
                }
                "clear" -> {
                    if (image != null || job != null) reset()
                    result.success(null)
                }
                else -> result.notImplemented()
            }
        }
    }

    fun foreground(value: Boolean) {
        resumed = value
        if (value) deliver()
    }

    fun accept(context: Context, intent: Intent) {
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val target = when (intent.action) {
            TRANSACTION -> "transaction"
            SMART, Intent.ACTION_SEND -> "smart"
            else -> return
        }
        val now = SystemClock.elapsedRealtime()
        if ((id != 0L && valid()) || now - lastDelivery < 750) return
        reset()
        id = sequence.incrementAndGet()
        deadline = now + 15_000
        handler.postDelayed(expiry, 15_000)
        if (intent.action != Intent.ACTION_SEND) {
            pending = target
            deliver()
            return
        }
        val uri = runCatching { SharedReceipt.grantedUri(context, intent) }.getOrNull()
        if (uri == null) {
            reset()
            return
        }
        val resolver = context.applicationContext.contentResolver
        val token = id
        val until = deadline
        try {
            job = worker.submit {
                val bytes = try {
                    SharedReceipt.decode(resolver, uri, until)
                } catch (_: Exception) {
                    null
                } catch (_: OutOfMemoryError) {
                    null
                }
                handler.post {
                    if (id != token) return@post
                    job = null
                    if (bytes == null || !valid()) {
                        reset()
                    } else {
                        image = bytes
                        pending = target
                        deliver()
                    }
                }
            }
        } catch (_: RejectedExecutionException) {
            reset()
        }
    }

    private fun valid() = SystemClock.elapsedRealtime() < deadline

    private fun deliver() {
        val destination = pending ?: return
        if (!ready || !resumed) return
        val now = SystemClock.elapsedRealtime()
        val remaining = deadline - now
        val token = id
        pending = null
        if (remaining <= 0 || image == null) reset()
        if (remaining <= 0) return
        lastDelivery = now
        shortcuts.invokeMethod("open", mapOf(
            "id" to token,
            "destination" to destination,
            "expires" to System.currentTimeMillis() + remaining,
        ))
    }

    fun reset() {
        handler.removeCallbacks(expiry)
        id = 0L
        pending = null
        image = null
        job?.cancel(true)
        job = null
    }

    fun dispose() {
        reset()
        shortcuts.setMethodCallHandler(null)
        receipts.setMethodCallHandler(null)
    }

    companion object {
        private val sequence = AtomicLong()
        // Never queue more providers behind a blocked read, even across activity recreation.
        private val worker = ThreadPoolExecutor(
            0, 1, 15, TimeUnit.SECONDS, SynchronousQueue<Runnable>(),
        )
    }
}
