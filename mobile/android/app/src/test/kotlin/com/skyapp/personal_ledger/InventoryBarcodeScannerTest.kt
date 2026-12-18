package com.skyapp.personal_ledger

import com.google.zxing.BarcodeFormat
import com.google.zxing.MultiFormatWriter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class InventoryBarcodeScannerTest {
    private fun renderBarcodePixels(
        contents: String,
        format: BarcodeFormat,
        width: Int = 360,
        height: Int = 140,
        rotated90: Boolean = false,
    ): Triple<IntArray, Int, Int> {
        val matrix = MultiFormatWriter().encode(contents, format, width, height)
        val rawW = matrix.width
        val rawH = matrix.height
        val pixels = IntArray(rawW * rawH)
        for (y in 0 until rawH) {
            for (x in 0 until rawW) {
                pixels[y * rawW + x] = if (matrix.get(x, y)) 0xFF000000.toInt() else 0xFFFFFFFF.toInt()
            }
        }
        if (!rotated90) {
            return Triple(pixels, rawW, rawH)
        }
        val rotPixels = IntArray(rawW * rawH)
        for (y in 0 until rawH) {
            val targetX = rawH - 1 - y
            for (x in 0 until rawW) {
                rotPixels[x * rawH + targetX] = pixels[y * rawW + x]
            }
        }
        return Triple(rotPixels, rawH, rawW)
    }

    @Test
    fun decodesCode128AndEan13Pixels() {
        val (code128Pixels, code128W, code128H) = renderBarcodePixels(
            "6901234567892",
            BarcodeFormat.CODE_128,
        )
        assertEquals(
            "6901234567892",
            BarcodePixelDecoder.decodePixels(code128Pixels, code128W, code128H),
        )

        val (eanPixels, eanW, eanH) = renderBarcodePixels(
            "6901234567892",
            BarcodeFormat.EAN_13,
            rotated90 = true,
        )
        assertEquals(
            "6901234567892",
            BarcodePixelDecoder.decodePixels(eanPixels, eanW, eanH),
        )
    }

    @Test
    fun returnsNullForBlankImageAndRejectsOversizedPayload() {
        val blank = IntArray(120 * 120) { 0xFFFFFFFF.toInt() }
        assertNull(BarcodePixelDecoder.decodePixels(blank, 120, 120))
        assertNull(BarcodePixelDecoder.normalizePayload("   \n\t "))
        assertNull(BarcodePixelDecoder.normalizePayload("1".repeat(65)))
        assertEquals("6901234567892", BarcodePixelDecoder.normalizePayload(" 6901234567892\n"))
    }
}
