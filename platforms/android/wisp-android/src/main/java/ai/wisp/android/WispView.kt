package ai.wisp.android

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.os.Build
import android.provider.Settings
import android.util.AttributeSet
import android.view.Choreographer
import android.view.MotionEvent
import android.view.View
import java.io.BufferedReader
import java.io.InputStreamReader
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.roundToInt

/**
 * Plays a Wisp document.
 *
 * ```
 * val view = findViewById<WispView>(R.id.wisp)
 * view.loadAsset("baby.wisp.json")
 * view.fire("cry")
 * ```
 *
 * One `Choreographer` frame does: `advance(dt)` → `render_rgba` → `Bitmap.copyPixelsFromBuffer`
 * → `invalidate()`. Touches are mapped from the view through the bitmap's on-screen rectangle
 * into artboard coordinates before they reach the engine.
 *
 * The backing bitmap is capped at [maxPixels] (default 1.5 MP) and drawn scaled to the view.
 * Lifecycle: stepping stops at rest, on detach, on pause, on screen-off and while not visible. The native
 * instance is *not* destroyed on detach (a detached view is often re-attached), only by [release].
 */
class WispView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0,
) : View(context, attrs, defStyleAttr) {

    companion object {
        /** Rasterization cap. 1.5 MP ≈ 1200×1250; enough for a full-screen phone artboard. */
        const val DEFAULT_MAX_PIXELS = 1_500_000

        /** Upper bound for [maxPixels]; beyond this a phone is just burning battery. */
        const val HARD_MAX_PIXELS = 8_000_000
    }

    /** Rasterization cap in pixels. Values outside `1..HARD_MAX_PIXELS` are clamped. */
    var maxPixels: Int = DEFAULT_MAX_PIXELS
        set(value) {
            val capped = value.coerceIn(1, HARD_MAX_PIXELS)
            if (field == capped) return
            field = capped
            refreshSurface()
        }

    /** How the artboard fits the view: [Wisp.FIT_CONTAIN] (default) or [Wisp.FIT_COVER]. */
    var fitMode: Int = Wisp.FIT_CONTAIN
        set(value) {
            val fit = if (value == Wisp.FIT_COVER) Wisp.FIT_COVER else Wisp.FIT_CONTAIN
            if (field == fit) return
            field = fit
            refreshSurface()
        }

    /** Colour behind the artboard, non-premultiplied `0xRRGGBBAA` (converted for the canvas). */
    var clearColor: Int = 0x00000000
        set(value) {
            if (field == value) return
            field = value
            if (!schedule.hasCallback) renderOnce()
        }

    /** Called for every engine event (`event`, `statechange`, `input`). */
    var eventListener: ((WispEvent) -> Unit)? = null

    /** Called when the layer→state map changes (cheap diff, at most once per frame). */
    var statesListener: ((Map<String, String>) -> Unit)? = null

    /** Wall time of each successful advancing frame, in milliseconds. */
    var frameListener: ((Double) -> Unit)? = null

    /** Rolling mean wall time of one advance + render + blit, in ms (debug overlay). */
    var frameTimeMs: Double = 0.0
        private set
    var frameCount: Long = 0L
        private set
    /** Successful frame submissions, including one-off layout redraws. */
    val framesRendered: Long get() = frameCount
    /** All Choreographer callbacks, including callbacks that could not render. */
    var frameCallbacksReceived: Long = 0L
        private set

    /** Size of the bitmap the engine rasterizes into (capped by [maxPixels]). */
    val renderWidth: Int get() = bufferWidth
    val renderHeight: Int get() = bufferHeight

    private var instance: Wisp? = null
    private var bitmap: Bitmap? = null
    private var buffer: ByteBuffer? = null
    private var bufferWidth = 0
    private var bufferHeight = 0
    private var surfaceDirty = true
    private var densityDpi = resources.configuration.densityDpi

    private val bitmapPaint = Paint(Paint.FILTER_BITMAP_FLAG)

    private var wantsPlay = true
    private var attached = false
    private var screenOn = true
    private var appInForeground = true
    private var lastStates: Map<String, String> = emptyMap()

    private val schedule = FrameSchedule()
    private var activePointerId = -1

    private val frameCallback = object : Choreographer.FrameCallback {
        override fun doFrame(frameTimeNanos: Long) {
            frameCallbacksReceived++
            val dt = schedule.beginFrame(frameTimeNanos) ?: return
            if (!canSchedule) {
                stopFrames()
                return
            }
            val rendered = step(dt)
            if (schedule.finishFrame(rendered && canSchedule && !isSettled)) {
                Choreographer.getInstance().postFrameCallback(this)
            }
        }
    }

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                // Stop stepping but keep the user's playback intent: locking the phone must not
                // cancel play(), or unlocking it never resumes (review finding #5).
                Intent.ACTION_SCREEN_OFF -> { screenOn = false; stopFrames() }
                Intent.ACTION_SCREEN_ON -> { screenOn = true; requestFrame() }
            }
        }
    }

    /** `false` when the system asks for reduced motion ("Remove animations"): start paused. */
    val systemAnimationsEnabled: Boolean
        get() = runCatching {
            Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) != 0f
        }.getOrDefault(true)

    // ───────────────────────── loading ─────────────────────────

    fun loadAsset(path: String, seed: Int = 1) {
        val json = context.assets.open(path).use { input ->
            BufferedReader(InputStreamReader(input, Charsets.UTF_8)).readText()
        }
        loadDocument(json, seed)
    }

    fun loadRawResource(resId: Int, seed: Int = 1) {
        val json = context.resources.openRawResource(resId).use { input ->
            BufferedReader(InputStreamReader(input, Charsets.UTF_8)).readText()
        }
        loadDocument(json, seed)
    }

    /** Parse [json] and start playing (paused when the system asks for reduced motion). */
    fun loadDocument(json: String, seed: Int = 1) {
        val created = Wisp.create(json, seed) // throws WispException on a bad document
        stopFrames()
        instance?.close()
        instance = created
        lastStates = emptyMap()
        wantsPlay = systemAnimationsEnabled
        surfaceDirty = true
        // Draw the rest frame immediately, even when we will not step (review finding #9).
        renderOnce()
        requestFrame()
        if (instance === created) emitStates(created.states())
    }

    /** Destroy the native instance. Idempotent; also safe to call from `onDestroy`. */
    fun release() {
        stopFrames()
        instance?.close()
        instance = null
        bitmap = null
        buffer = null
        bufferWidth = 0
        bufferHeight = 0
        surfaceDirty = true
    }

    // ───────────────────────── driving ─────────────────────────

    fun fire(name: String): Boolean = (instance?.fire(name) ?: false).also {
        if (it) requestFrame()
    }

    fun setNumber(name: String, value: Double): Boolean = wakeOnChange(instance?.setNumber(name, value))

    fun setBool(name: String, value: Boolean): Boolean = wakeOnChange(instance?.setBool(name, value))

    fun setString(name: String, value: String): Boolean = wakeOnChange(instance?.setString(name, value))

    private fun wakeOnChange(accepted: Boolean?): Boolean {
        if (accepted != true) return false
        if (!isSettled) requestFrame()
        return true
    }

    /** layer name → current state name. */
    fun states(): Map<String, String> = instance?.states() ?: emptyMap()

    val isSettled: Boolean get() = instance?.isSettled ?: false

    /** Whether playback is requested and the view can schedule frames. */
    val isPlaying: Boolean get() = canSchedule

    private val canSchedule: Boolean
        get() = wantsPlay && instance != null && attached && isShown && windowVisibility == VISIBLE &&
            screenOn && appInForeground && width > 0 && height > 0

    fun play() {
        wantsPlay = true
        requestFrame()
    }

    fun pause() {
        wantsPlay = false
        stopFrames()
    }

    fun togglePlayPause() = if (wantsPlay) pause() else play()

    /**
     * The app left the foreground (or the view is going away): tell the document the pointer is
     * gone — a touch *end* is only `pointerUp` (SPEC errata 0.1.4 §9) — then stop stepping.
     */
    fun onAppBackgrounded() {
        // A press in flight must be cancelled first: pointerLeave() does not clear
        // pointer.down, so backgrounding mid-touch would leave it stuck (re-review #7).
        if (activePointerId >= 0) instance?.pointerCancel()
        instance?.pointerLeave()
        activePointerId = -1
        appInForeground = false
        stopFrames()
    }

    /** Allow playback again after [onAppBackgrounded], preserving the host's play or pause request. */
    fun onAppForegrounded() {
        appInForeground = true
        requestFrame()
    }

    // ───────────────────────── frame ─────────────────────────

    private fun requestFrame() {
        if (canSchedule && schedule.request()) {
            Choreographer.getInstance().postFrameCallback(frameCallback)
        }
    }

    private fun stopFrames() {
        if (schedule.stop()) Choreographer.getInstance().removeFrameCallback(frameCallback)
    }

    private fun refreshSurface() {
        surfaceDirty = true
        if (!schedule.hasCallback) renderOnce()
    }

    /** Render one frame without advancing time (paused load, resize, reduced motion). */
    private fun renderOnce() {
        val wisp = instance ?: return
        if (width <= 0 || height <= 0) return
        ensureSurface(width, height)
        paintFrame(wisp, 0.0) ?: return
        invalidate()
        emitStates(wisp.states())
    }

    private fun step(dt: Double): Boolean {
        val wisp = instance ?: return false
        ensureSurface(width, height)
        val elapsedMs = paintFrame(wisp, dt) ?: return false
        invalidate()
        wisp.drainEvents().forEach { eventListener?.invoke(it) }
        if (instance === wisp) emitStates(wisp.states())
        if (instance === wisp) frameListener?.invoke(elapsedMs)
        return true
    }

    private fun paintFrame(wisp: Wisp, dt: Double): Double? {
        val buf = buffer ?: return null
        val bmp = bitmap ?: return null
        val started = System.nanoTime()

        wisp.advance(dt)
        buf.clear()
        if (wisp.renderRgba(buf, bufferWidth, bufferHeight, fitMode, clearColor)) {
            buf.rewind()
            bmp.copyPixelsFromBuffer(buf)
        } else {
            return null
        }

        val elapsedMs = (System.nanoTime() - started) / 1_000_000.0
        frameTimeMs = if (frameTimeMs == 0.0) elapsedMs else frameTimeMs * 0.9 + elapsedMs * 0.1
        frameCount++
        return elapsedMs
    }

    private fun emitStates(states: Map<String, String>) {
        if (states == lastStates) return
        lastStates = states
        statesListener?.invoke(states)
    }

    private fun ensureSurface(viewWidth: Int, viewHeight: Int) {
        if (viewWidth <= 0 || viewHeight <= 0) return
        val size = Geometry.bufferSize(viewWidth, viewHeight, maxPixels)
        if (!surfaceDirty && buffer != null && size[0] == bufferWidth && size[1] == bufferHeight) return
        bufferWidth = size[0]
        bufferHeight = size[1]
        buffer = ByteBuffer.allocateDirect(bufferWidth * bufferHeight * 4).order(ByteOrder.nativeOrder())
        bitmap = Bitmap.createBitmap(bufferWidth, bufferHeight, Bitmap.Config.ARGB_8888)
        surfaceDirty = false
    }

    // ───────────────────────── drawing ─────────────────────────

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (clearColor != 0x00000000) canvas.drawColor(Geometry.rgbaToArgb(clearColor))
        val bmp = bitmap ?: return
        val dst = Geometry.destination(width, height, bmp.width, bmp.height, fitMode)
        if (dst[2] <= dst[0] || dst[3] <= dst[1]) return
        canvas.drawBitmap(bmp, null, android.graphics.Rect(dst[0], dst[1], dst[2], dst[3]), bitmapPaint)
    }

    // ───────────────────────── input ─────────────────────────

    override fun onTouchEvent(event: MotionEvent): Boolean {
        val wisp = instance ?: return false
        // A touch before layout (or after a collapse) has no geometry to map through.
        if (width <= 0 || height <= 0 || bufferWidth <= 0 || bufferHeight <= 0) return false
        val bmp = bitmap ?: return false
        val dst = Geometry.destination(width, height, bmp.width, bmp.height, fitMode)

        // Which pointer (if any) this event is about, per the tracked primary pointer.
        val pointerIndex = when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> 0
            MotionEvent.ACTION_MOVE -> event.findPointerIndex(activePointerId)
            else -> event.actionIndex
        }
        val pointerId = if (pointerIndex >= 0) event.getPointerId(pointerIndex) else -1
        val action = TouchPolicy.actionFor(event.actionMasked, activePointerId, pointerId)
        if (action == TouchPolicy.Action.DOWN) parent?.requestDisallowInterceptTouchEvent(true)

        when (action) {
            TouchPolicy.Action.DOWN, TouchPolicy.Action.MOVE, TouchPolicy.Action.UP ->
                send(wisp, action, event, pointerIndex, dst)
            // SPEC 0.1.9 / contract revision 3: a stolen gesture cancels the press — no synthetic
            // `pointerup` (no phantom click) and no movement (position, velocity and presence
            // stay exactly as they were).
            TouchPolicy.Action.CANCEL -> wisp.pointerCancel()
            TouchPolicy.Action.IGNORE -> return true
        }

        when (action) {
            TouchPolicy.Action.DOWN -> activePointerId = pointerId
            TouchPolicy.Action.UP, TouchPolicy.Action.CANCEL -> activePointerId = -1
            else -> Unit
        }
        requestFrame()
        return true
    }

    override fun onHoverEvent(event: MotionEvent): Boolean {
        val wisp = instance ?: return super.onHoverEvent(event)
        if (event.actionMasked == MotionEvent.ACTION_HOVER_EXIT) {
            wisp.pointerLeave()
        } else {
            val bmp = bitmap ?: return super.onHoverEvent(event)
            val dst = Geometry.destination(width, height, bmp.width, bmp.height, fitMode)
            val point = mapToArtboard(wisp, event.x, event.y, dst)
            wisp.pointerMove(point[0].toDouble(), point[1].toDouble())
        }
        requestFrame()
        return true
    }

    private fun send(wisp: Wisp, action: TouchPolicy.Action, event: MotionEvent, index: Int, dst: IntArray) {
        if (index < 0) return
        val ab = mapToArtboard(wisp, event.getX(index), event.getY(index), dst)
        val x = ab[0].toDouble()
        val y = ab[1].toDouble()
        when (action) {
            TouchPolicy.Action.DOWN -> {
                wisp.pointerMove(x, y)
                wisp.pointerDown(x, y)
            }
            TouchPolicy.Action.MOVE -> wisp.pointerMove(x, y)
            TouchPolicy.Action.UP -> wisp.pointerUp(x, y)
            else -> Unit
        }
    }

    private fun mapToArtboard(wisp: Wisp, x: Float, y: Float, dst: IntArray): FloatArray {
        val point = Geometry.viewToRaster(x, y, dst, bufferWidth, bufferHeight)
        return wisp.viewToArtboard(point[0].toDouble(), point[1].toDouble(), bufferWidth, bufferHeight, fitMode)
    }

    // ───────────────────────── lifecycle ─────────────────────────

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        attached = true
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_SCREEN_ON)
        }
        if (Build.VERSION.SDK_INT >= 33) {
            context.registerReceiver(screenReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            context.registerReceiver(screenReceiver, filter)
        }
        // Re-attached (RecyclerView, ViewPager2, transitions): the instance was kept, so just
        // redraw and resume (review finding #8).
        if (instance != null) {
            renderOnce()
            requestFrame()
        }
    }

    override fun onDetachedFromWindow() {
        attached = false
        stopFrames()
        if (activePointerId >= 0) instance?.pointerCancel()
        instance?.pointerLeave()
        activePointerId = -1
        runCatching { context.unregisterReceiver(screenReceiver) }
        // Deliberately not release(): detach is not death. Callers that own the view call
        // release() from onDestroy (the demo does).
        super.onDetachedFromWindow()
    }

    override fun onVisibilityChanged(changedView: View, visibility: Int) {
        super.onVisibilityChanged(changedView, visibility)
        if (!attached) return
        if (canSchedule) requestFrame() else stopFrames()
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        if (!attached) return
        if (visibility == VISIBLE) requestFrame() else stopFrames()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (densityDpi != newConfig.densityDpi) {
            densityDpi = newConfig.densityDpi
            refreshSurface()
        }
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        // Rotation or split-screen while paused must still show a frame (review finding #9).
        refreshSurface()
        if (!isSettled) requestFrame()
    }
}

/** Tracks the one outstanding callback and discards elapsed time when the clock stops. */
internal class FrameSchedule {
    var hasCallback = false
        private set
    private var lastFrameNanos: Long? = null

    fun request(): Boolean {
        if (hasCallback) return false
        hasCallback = true
        return true
    }

    fun beginFrame(now: Long): Double? {
        if (!hasCallback) return null
        hasCallback = false
        val dt = lastFrameNanos?.let { ((now - it) / 1e9).coerceIn(0.0, 0.25) } ?: (1.0 / 60)
        lastFrameNanos = now
        return dt
    }

    fun finishFrame(keepRunning: Boolean): Boolean {
        if (keepRunning) return request()
        // A listener may have requested a frame during the one that just settled.
        if (!hasCallback) lastFrameNanos = null
        return false
    }

    fun stop(): Boolean {
        val wasScheduled = hasCallback
        hasCallback = false
        lastFrameNanos = null
        return wasScheduled
    }
}

/**
 * Pure layout/colour math, kept out of the View so it is unit-testable on the JVM
 * (no `android.graphics` types).
 */
internal object Geometry {
    /** Raster buffer size for a view, capped at [maxPixels]. */
    fun bufferSize(viewWidth: Int, viewHeight: Int, maxPixels: Int): IntArray {
        val cap = maxPixels.coerceIn(1, WispView.HARD_MAX_PIXELS)
        val scale = minOf(1.0, kotlin.math.sqrt(cap.toDouble() / (viewWidth.toDouble() * viewHeight)))
        return intArrayOf(
            maxOf(1, (viewWidth * scale).roundToInt()),
            maxOf(1, (viewHeight * scale).roundToInt()),
        )
    }

    /** `[left, top, right, bottom]` of the bitmap inside the view, for contain/cover. */
    fun destination(viewWidth: Int, viewHeight: Int, bmpWidth: Int, bmpHeight: Int, fit: Int): IntArray {
        if (viewWidth <= 0 || viewHeight <= 0 || bmpWidth <= 0 || bmpHeight <= 0) return intArrayOf(0, 0, 0, 0)
        val sx = viewWidth.toDouble() / bmpWidth
        val sy = viewHeight.toDouble() / bmpHeight
        val scale = if (fit == Wisp.FIT_COVER) maxOf(sx, sy) else minOf(sx, sy)
        val dw = (bmpWidth * scale).roundToInt()
        val dh = (bmpHeight * scale).roundToInt()
        val left = (viewWidth - dw) / 2
        val top = (viewHeight - dh) / 2
        return intArrayOf(left, top, left + dw, top + dh)
    }

    /**
     * View point → raster bitmap point, inverting [destination] (review finding #17).
     * `dst` is the bitmap's rectangle in the view; `bmpWidth`/`bmpHeight` are the
     * bitmap's own size, so this also undoes the contain/cover scale and any crop.
     */
    fun viewToRaster(viewX: Float, viewY: Float, dst: IntArray, bmpWidth: Int, bmpHeight: Int): FloatArray {
        val w = dst[2] - dst[0]
        val h = dst[3] - dst[1]
        if (w <= 0 || h <= 0 || bmpWidth <= 0 || bmpHeight <= 0) return floatArrayOf(0f, 0f)
        return floatArrayOf(
            (viewX - dst[0]) * bmpWidth / w,
            (viewY - dst[1]) * bmpHeight / h,
        )
    }

    /** `0xRRGGBBAA` (engine order) → `0xAARRGGBB` (Android canvas order). */
    fun rgbaToArgb(rgba: Int): Int = ((rgba and 0xFF) shl 24) or (rgba ushr 8)
}

/**
 * Which pointer call a `MotionEvent` becomes. Pure so the mapping — the part the native
 * review found defects in (multi-touch hijack, phantom click on cancel) — is unit-tested
 * on the JVM without an Android device.
 */
internal object TouchPolicy {
    enum class Action { DOWN, MOVE, UP, CANCEL, IGNORE }

    /**
     * @param actionMasked `MotionEvent.getActionMasked()`
     * @param activePointerId the pointer currently driving the document, or -1
     * @param pointerId the pointer this event is about, or -1 when unknown
     */
    fun actionFor(actionMasked: Int, activePointerId: Int, pointerId: Int): Action = when (actionMasked) {
        // 0 = ACTION_DOWN, 2 = ACTION_MOVE, 1 = ACTION_UP, 3 = ACTION_CANCEL,
        // 6 = ACTION_POINTER_UP (a secondary finger lifting).
        0 -> Action.DOWN
        2 -> if (pointerId >= 0 && pointerId == activePointerId) Action.MOVE else Action.IGNORE
        // 1 = ACTION_UP: only the tracked pointer may end the press. Another finger lifting
        // after the primary already ended must not send a stray pointerUp at its coordinates.
        1 -> if (pointerId >= 0 && pointerId == activePointerId) Action.UP else Action.IGNORE
        3 -> if (activePointerId >= 0) Action.CANCEL else Action.IGNORE
        6 -> if (pointerId >= 0 && pointerId == activePointerId) Action.UP else Action.IGNORE
        else -> Action.IGNORE
    }
}
