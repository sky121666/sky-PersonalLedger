package com.skyapp.personal_ledger

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import android.os.Process
import android.os.SystemClock
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer

internal object SharedReceipt {
    private const val MAX_INPUT = 8 * 1024 * 1024
    private const val MAX_EDGE = 2048
    private const val MAX_PIXELS = 40_000_000L

    @Suppress("DEPRECATION")
    fun grantedUri(context: Context, intent: Intent): Uri? {
        if (intent.action != Intent.ACTION_SEND || intent.type?.startsWith("image/") != true ||
            intent.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION == 0
        ) return null
        val clip = intent.clipData
        if (clip != null && clip.itemCount != 1) return null
        val clipped = clip?.getItemAt(0)?.uri
        val uri = if (intent.hasExtra(Intent.EXTRA_STREAM)) {
            intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM) ?: return null
        } else clipped ?: return null
        if (clip != null && clipped != uri) return null
        if (uri.scheme != ContentResolver.SCHEME_CONTENT || uri.authority.isNullOrBlank()) return null
        val grant = context.checkUriPermission(
            uri, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_READ_URI_PERMISSION,
        )
        return uri.takeIf { grant == PackageManager.PERMISSION_GRANTED }
    }

    // Snapshot once. A provider can return different bytes on a second open.
    fun decode(resolver: ContentResolver, uri: Uri, deadline: Long): ByteArray? {
        fun expired() = Thread.currentThread().isInterrupted || SystemClock.elapsedRealtime() >= deadline
        if (expired() || resolver.getType(uri)?.startsWith("image/") != true) return null
        val input = resolver.openInputStream(uri)?.use { stream ->
            val bytes = ByteArrayOutputStream()
            val buffer = ByteArray(32 * 1024)
            while (!expired()) {
                val count = stream.read(buffer)
                if (count < 0) break
                if (count == 0 || bytes.size() + count > MAX_INPUT) return null
                bytes.write(buffer, 0, count)
            }
            if (expired() || bytes.size() == 0) return null
            bytes.toByteArray()
        } ?: return null
        val bitmap = if (Build.VERSION.SDK_INT >= 28) {
            ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(input))) { decoder, info, _ ->
                require(!info.isAnimated && info.mimeType.startsWith("image/"))
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                decoder.setTargetSampleSize(sample(info.size.width, info.size.height))
            }
        } else {
            val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(input, 0, input.size, options)
            options.inSampleSize = sample(options.outWidth, options.outHeight)
            options.inJustDecodeBounds = false
            BitmapFactory.decodeByteArray(input, 0, input.size, options) ?: return null
        }
        try {
            if (expired() || maxOf(bitmap.width, bitmap.height) > MAX_EDGE) return null
            val output = ByteArrayOutputStream()
            if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 90, output) ||
                expired() || output.size() !in 1..MAX_INPUT
            ) return null
            return output.toByteArray()
        } finally {
            bitmap.recycle()
        }
    }

    private fun sample(width: Int, height: Int): Int {
        require(width > 0 && height > 0 && width.toLong() * height <= MAX_PIXELS)
        var factor = 1
        while (maxOf(width, height) > MAX_EDGE * factor) factor *= 2
        return factor
    }
}
