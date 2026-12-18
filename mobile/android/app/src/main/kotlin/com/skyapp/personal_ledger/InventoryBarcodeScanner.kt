package com.skyapp.personal_ledger

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.LuminanceSource
import com.google.zxing.MultiFormatReader
import com.google.zxing.NotFoundException
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.GlobalHistogramBinarizer
import com.google.zxing.common.HybridBinarizer
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel
import java.util.EnumMap
import java.util.concurrent.Executors
import kotlin.math.max

internal object BarcodePixelDecoder {
    private val supportedFormats = listOf(
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E,
        BarcodeFormat.CODE_128,
        BarcodeFormat.CODE_39,
        BarcodeFormat.CODE_93,
        BarcodeFormat.ITF,
        BarcodeFormat.CODABAR,
        BarcodeFormat.QR_CODE,
        BarcodeFormat.DATA_MATRIX,
        BarcodeFormat.AZTEC,
        BarcodeFormat.PDF_417,
    )

    private val decodeHints: Map<DecodeHintType, Any> = EnumMap<DecodeHintType, Any>(
        DecodeHintType::class.java,
    ).apply {
        put(DecodeHintType.TRY_HARDER, true)
        put(DecodeHintType.ALSO_INVERTED, true)
        put(DecodeHintType.POSSIBLE_FORMATS, supportedFormats)
    }

    fun normalizePayload(raw: String?): String? {
        if (raw == null) return null
        val cleaned = raw.replace(Regex("[\r\n\t]"), "").trim()
        if (cleaned.isEmpty() || cleaned.length > 64) return null
        return cleaned
    }

    fun decodePixels(pixels: IntArray, width: Int, height: Int): String? {
        if (width <= 0 || height <= 0 || pixels.size < width * height) {
            return null
        }
        tryDecode(RGBLuminanceSource(width, height, pixels))?.let { return it }
        val rotated = rotate90Clockwise(pixels, width, height)
        return tryDecode(RGBLuminanceSource(height, width, rotated))
    }

    private fun tryDecode(source: LuminanceSource): String? {
        val reader = MultiFormatReader()
        reader.setHints(decodeHints)
        val hybrid = try {
            reader.decodeWithState(BinaryBitmap(HybridBinarizer(source)))
        } catch (_: NotFoundException) {
            null
        } finally {
            reader.reset()
        }
        normalizePayload(hybrid?.text)?.let { return it }

        val histogram = try {
            reader.decodeWithState(BinaryBitmap(GlobalHistogramBinarizer(source)))
        } catch (_: NotFoundException) {
            null
        } finally {
            reader.reset()
        }
        return normalizePayload(histogram?.text)
    }

    private fun rotate90Clockwise(pixels: IntArray, width: Int, height: Int): IntArray {
        val rotated = IntArray(width * height)
        for (y in 0 until height) {
            val rowOffset = y * width
            val targetX = height - 1 - y
            for (x in 0 until width) {
                rotated[x * height + targetX] = pixels[rowOffset + x]
            }
        }
        return rotated
    }
}

internal class InventoryBarcodeScanner private constructor(messenger: BinaryMessenger) {
    companion object {
        private const val CHANNEL_NAME = "personal_ledger/barcode"
        private const val MAX_IMAGE_BYTES = 4 * 1024 * 1024
        private const val MAX_DIMENSION = 1600

        fun install(messenger: BinaryMessenger): InventoryBarcodeScanner =
            InventoryBarcodeScanner(messenger)
    }

    private val channel = MethodChannel(messenger, CHANNEL_NAME)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor()

    init {
        channel.setMethodCallHandler { call, result ->
            if (call.method != "decodeBarcode") {
                result.notImplemented()
                return@setMethodCallHandler
            }
            val bytes = call.argument<ByteArray>("bytes")
            if (bytes == null || bytes.isEmpty()) {
                result.error("INVALID_ARGUMENTS", "缺少图片参数", null)
                return@setMethodCallHandler
            }
            if (bytes.size > MAX_IMAGE_BYTES) {
                result.error("IMAGE_TOO_LARGE", "图片不能超过 4 MiB", null)
                return@setMethodCallHandler
            }
            executor.execute {
                try {
                    val code = decodeImageBytes(bytes)
                    mainHandler.post { result.success(code) }
                } catch (err: IllegalArgumentException) {
                    mainHandler.post {
                        result.error("INVALID_IMAGE", err.message ?: "无法解析图片数据", null)
                    }
                } catch (err: Exception) {
                    mainHandler.post {
                        result.error("DECODE_FAILED", err.message ?: "本地条码识别失败", null)
                    }
                }
            }
        }
    }

    private fun decodeImageBytes(bytes: ByteArray): String? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
            throw IllegalArgumentException("无法解析图片数据")
        }
        val longest = max(bounds.outWidth, bounds.outHeight)
        var sampleSize = 1
        while (longest / sampleSize > MAX_DIMENSION) {
            sampleSize *= 2
        }
        val options = BitmapFactory.Options().apply {
            inSampleSize = sampleSize
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
            ?: throw IllegalArgumentException("无法解析图片数据")
        val argbBitmap = if (decoded.config == Bitmap.Config.ARGB_8888) {
            decoded
        } else {
            val copy = decoded.copy(Bitmap.Config.ARGB_8888, false)
            decoded.recycle()
            copy ?: throw IllegalArgumentException("无法转换图片格式")
        }
        return try {
            val width = argbBitmap.width
            val height = argbBitmap.height
            val pixels = IntArray(width * height)
            argbBitmap.getPixels(pixels, 0, width, 0, 0, width, height)
            BarcodePixelDecoder.decodePixels(pixels, width, height)
        } finally {
            argbBitmap.recycle()
        }
    }
}
