package ai.wisp.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer

/**
 * JVM tests for the pure parts of the platform wrapper — the logic that the native
 * boundary review found defects in. The native calls themselves are covered by the
 * emulator run (see `docs/VERIFICATION.md`); `org.json` and
 * `android.graphics` are Android-only, so those paths are exercised there.
 */
class WrapperLogicTest {

    @Test
    fun abiMismatchIncludesTheActualAndRequiredRevisions() {
        Wisp.requireABIRevision(4)
        for (revision in listOf(3, 5)) {
            val error = runCatching { Wisp.requireABIRevision(revision) }.exceptionOrNull()
            assertTrue(error is WispException)
            assertTrue(error?.message.orEmpty().contains("implements C ABI revision $revision"))
            assertTrue(error?.message.orEmpty().contains("requires revision 4"))
        }
    }

    @Test
    fun frameScheduleSleepsAndResumesWithAnOrdinaryStep() {
        val schedule = FrameSchedule()
        assertTrue(schedule.request())
        assertFalse(schedule.request())
        assertEquals(1.0 / 60, schedule.beginFrame(1_000_000_000)!!, 0.0)
        assertTrue(schedule.finishFrame(keepRunning = true))
        assertEquals(0.020, schedule.beginFrame(1_020_000_000)!!, 0.0)
        assertFalse(schedule.finishFrame(keepRunning = false))
        assertFalse(schedule.hasCallback)
        assertNull(schedule.beginFrame(6_020_000_000))

        assertTrue(schedule.request())
        assertEquals(1.0 / 60, schedule.beginFrame(6_020_000_000)!!, 0.0)
        assertFalse(schedule.finishFrame(keepRunning = false))
        assertFalse(schedule.hasCallback)
    }

    @Test
    fun frameSchedulePreservesRequestsFromListenersAndCancelsOnPause() {
        val schedule = FrameSchedule()
        assertTrue(schedule.request())
        assertNotNull(schedule.beginFrame(1_000_000_000))
        assertTrue(schedule.request()) // play or an input from a listener during delivery
        assertFalse(schedule.finishFrame(keepRunning = false))
        assertTrue(schedule.hasCallback)
        assertTrue(schedule.stop())
        assertNull(schedule.beginFrame(1_016_000_000))
        assertTrue(schedule.request())
        assertEquals(1.0 / 60, schedule.beginFrame(2_000_000_000)!!, 0.0)
    }

    // ── review finding #1: no out-of-bounds native write ──────────────────────

    @Test
    fun renderArgsAcceptAnExactlySizedDirectBuffer() {
        val buf = ByteBuffer.allocateDirect(16 * 8 * 4)
        assertNull(RenderCheck.problem(buf, 16, 8, Wisp.FIT_CONTAIN))
    }

    @Test
    fun renderArgsRejectAnUndersizedBuffer() {
        val tiny = ByteBuffer.allocateDirect(16)
        val problem = RenderCheck.problem(tiny, 100, 100, Wisp.FIT_CONTAIN)
        assertNotNull("a 16-byte buffer must not be accepted for a 100x100 frame", problem)
        assertTrue(problem!!.contains("needs 40000B"))
    }

    @Test
    fun renderArgsRejectAHeapBuffer() {
        val heap = ByteBuffer.allocate(64)
        assertNotNull("JNA needs a direct buffer", RenderCheck.problem(heap, 4, 4, Wisp.FIT_CONTAIN))
    }

    @Test
    fun renderArgsRejectZeroAndNegativeSizes() {
        val buf = ByteBuffer.allocateDirect(64)
        assertNotNull(RenderCheck.problem(buf, 0, 4, Wisp.FIT_CONTAIN))
        assertNotNull(RenderCheck.problem(buf, 4, 0, Wisp.FIT_CONTAIN))
        assertNotNull(RenderCheck.problem(buf, -4, 4, Wisp.FIT_CONTAIN))
    }

    @Test
    fun renderArgsRejectSizesAboveTheContractLimit() {
        val buf = ByteBuffer.allocateDirect(64)
        assertNotNull(RenderCheck.problem(buf, Wisp.MAX_DIMENSION + 1, 1, Wisp.FIT_CONTAIN))
        // The old signed-int stride wrapped for widths just above 0x4000_0000.
        assertNotNull(RenderCheck.problem(buf, 0x4000_0001, 1, Wisp.FIT_CONTAIN))
    }

    @Test
    fun renderArgsRejectAnInvalidFit() {
        val buf = ByteBuffer.allocateDirect(64)
        assertNotNull(RenderCheck.problem(buf, 4, 4, 7))
        assertNull(RenderCheck.problem(buf, 4, 4, Wisp.FIT_COVER))
    }

    @Test
    fun renderArgsUseRemainingNotCapacity() {
        val buf = ByteBuffer.allocateDirect(64)
        buf.position(32)
        assertNotNull("only 32 bytes remain", RenderCheck.problem(buf, 4, 4, Wisp.FIT_CONTAIN))
        buf.position(0)
        assertNull(RenderCheck.problem(buf, 4, 4, Wisp.FIT_CONTAIN))
    }

    // ── review finding #9: buffer sizing and per-view caps ────────────────────

    @Test
    fun bufferSizeIsViewSizedUnderTheCap() {
        assertEquals(720, Geometry.bufferSize(720, 1232, WispView.DEFAULT_MAX_PIXELS)[0])
        assertEquals(1232, Geometry.bufferSize(720, 1232, WispView.DEFAULT_MAX_PIXELS)[1])
    }

    @Test
    fun bufferSizeScalesDownToThePixelCap() {
        val (w, h) = Geometry.bufferSize(4000, 4000, 1_000_000).let { it[0] to it[1] }
        assertTrue("capped area, got ${w}x$h", w.toLong() * h.toLong() <= 1_000_000L)
        assertTrue(w > 1 && h > 1)
    }

    @Test
    fun bufferSizeSurvivesADegenerateCap() {
        val size = Geometry.bufferSize(1080, 1920, 0)
        assertTrue("maxPixels 0 must clamp, not crash", size[0] >= 1 && size[1] >= 1)
        val negative = Geometry.bufferSize(1080, 1920, -50)
        assertTrue(negative[0] >= 1 && negative[1] >= 1)
    }

    // ── review finding #17: touch mapping inverts the blit rectangle ──────────

    @Test
    fun destinationLetterboxesWithContain() {
        // 720x1232 view, 360x1232 bitmap: contain scales to 360x1232, centred horizontally.
        val dst = Geometry.destination(720, 1232, 360, 1232, Wisp.FIT_CONTAIN)
        assertEquals(180, dst[0])
        assertEquals(0, dst[1])
        assertEquals(540, dst[2])
        assertEquals(1232, dst[3])
    }

    @Test
    fun destinationCropsWithCover() {
        // 720x1232 view, 360x1232 bitmap, cover: scale up and crop vertically -> negative top.
        val dst = Geometry.destination(720, 1232, 360, 1232, Wisp.FIT_COVER)
        assertEquals(0, dst[0])
        assertEquals(720, dst[2])
        assertTrue("cover must overflow the view, got ${dst[3]}", dst[3] > 1232)
    }

    @Test
    fun viewToRasterInvertsDestination() {
        val dst = Geometry.destination(720, 1232, 360, 1232, Wisp.FIT_CONTAIN)
        val leftEdge = Geometry.viewToRaster(180f, 0f, dst, 360, 1232)
        assertEquals(0f, leftEdge[0], 0.01f)
        assertEquals(0f, leftEdge[1], 0.01f)
        val centre = Geometry.viewToRaster(360f, 616f, dst, 360, 1232)
        assertEquals(180f, centre[0], 0.01f)
        assertEquals(616f, centre[1], 0.01f)
    }

    @Test
    fun viewToRasterHandlesCoverCrop() {
        val dst = Geometry.destination(720, 1232, 360, 1232, Wisp.FIT_COVER)
        // The view centre is the bitmap centre whatever the fit.
        val centre = Geometry.viewToRaster(360f, 616f, dst, 360, 1232)
        assertEquals(180f, centre[0], 0.01f)
        assertEquals(616f, centre[1], 0.01f)
        // Under cover the bitmap is scaled up by 2x and cropped: the bitmap's own top
        // edge sits above the view (dst top is negative), so the view's top row is the
        // middle of the bitmap, and the bitmap's top maps to a negative view y.
        val viewTop = Geometry.viewToRaster(360f, 0f, dst, 360, 1232)
        assertEquals(308f, viewTop[1], 0.5f)
        val bitmapTop = Geometry.viewToRaster(360f, dst[1].toFloat(), dst, 360, 1232)
        assertEquals(0f, bitmapTop[1], 0.01f)
    }

    @Test
    fun viewToRasterDegenerateRectIsSafe() {
        val dst = Geometry.destination(0, 0, 360, 1232, Wisp.FIT_CONTAIN)
        val p = Geometry.viewToRaster(10f, 10f, dst, 360, 1232)
        assertEquals(0f, p[0], 0.0f)
        assertEquals(0f, p[1], 0.0f)
    }

    // ── review finding #4: clear colour byte order ────────────────────────────

    @Test
    fun clearColorConvertsRgbaToArgb() {
        // engine: 0xRRGGBBAA. Opaque red RGBA = 0xFF0000FF -> ARGB 0xFFFF0000.
        assertEquals(0xFFFF0000.toInt(), Geometry.rgbaToArgb(0xFF0000FF.toInt()))
        // opaque green RGBA = 0x00FF00FF -> ARGB 0xFF00FF00.
        assertEquals(0xFF00FF00.toInt(), Geometry.rgbaToArgb(0x00FF00FF.toInt()))
        // fully transparent stays transparent.
        assertEquals(0x00000000, Geometry.rgbaToArgb(0x00000000))
        // opaque blue RGBA = 0x0000FFFF -> ARGB 0xFF0000FF.
        assertEquals(0xFF0000FF.toInt(), Geometry.rgbaToArgb(0x0000FFFF))
    }

    // ── review finding #11: event fields survive the drain ────────────────────

    @Test
    fun eventCarriesEveryFieldTheRuntimeReports() {
        val e = WispEvent(
            type = "statechange",
            layer = "mood",
            from = "idle",
            to = "cry",
            time = 1.5,
            rawJson = "{}",
        )
        assertEquals("mood", e.layer)
        assertEquals("idle", e.from)
        assertEquals("cry", e.to)
        val input = WispEvent(type = "input", name = "energy", value = "0.8", time = 2.0)
        assertEquals("0.8", input.value)
    }

    // ── review finding #7 / SPEC 0.1.9: a cancel is a cancel, not a click ─────

    @Test
    fun cancelNeverBecomesAnUp() {
        // The old code sent pointerUp on ACTION_CANCEL, which completed a click.
        assertEquals(TouchPolicy.Action.CANCEL, TouchPolicy.actionFor(3, activePointerId = 0, pointerId = 0))
    }

    @Test
    fun cancelWithoutAPressIsIgnored() {
        assertEquals(TouchPolicy.Action.IGNORE, TouchPolicy.actionFor(3, activePointerId = -1, pointerId = 0))
    }

    @Test
    fun onlyTheTrackedPointerMovesTheDocument() {
        assertEquals(TouchPolicy.Action.MOVE, TouchPolicy.actionFor(2, activePointerId = 3, pointerId = 3))
        // A second finger must not hijack the coordinates.
        assertEquals(TouchPolicy.Action.IGNORE, TouchPolicy.actionFor(2, activePointerId = 3, pointerId = 4))
    }

    @Test
    fun aSecondaryFingerLiftingIsIgnoredUnlessItIsThePrimary() {
        assertEquals(TouchPolicy.Action.IGNORE, TouchPolicy.actionFor(6, activePointerId = 0, pointerId = 1))
        assertEquals(TouchPolicy.Action.UP, TouchPolicy.actionFor(6, activePointerId = 0, pointerId = 0))
    }

    @Test
    fun thePrimaryUpStillEndsThePress() {
        assertEquals(TouchPolicy.Action.UP, TouchPolicy.actionFor(1, activePointerId = 0, pointerId = 0))
        assertEquals(TouchPolicy.Action.DOWN, TouchPolicy.actionFor(0, activePointerId = -1, pointerId = 0))
    }

    // ── re-review #2: an off-thread close must fail, not leak ─────────────────

    @Test
    fun offThreadCallsAreRejectedByTheThreadGuard() {
        val owner = Thread.currentThread()
        ThreadGuard.checkOwner(owner) // same thread: no throw
        var thrown = false
        val t = Thread {
            try {
                ThreadGuard.checkOwner(owner)
            } catch (_: IllegalStateException) {
                thrown = true
            }
        }
        t.start()
        t.join()
        assertTrue("a call from another thread must throw", thrown)
    }

    // ── re-review #7: a lifting finger that is not the tracked one is ignored ──

    @Test
    fun aStrayUpFromAnUntrackedPointerIsIgnored() {
        // finger 0 was the press and already ended; finger 1's UP must not send pointerUp.
        assertEquals(TouchPolicy.Action.IGNORE, TouchPolicy.actionFor(1, activePointerId = -1, pointerId = 1))
        assertEquals(TouchPolicy.Action.UP, TouchPolicy.actionFor(1, activePointerId = 2, pointerId = 2))
        assertEquals(TouchPolicy.Action.IGNORE, TouchPolicy.actionFor(1, activePointerId = 2, pointerId = 3))
    }
}
