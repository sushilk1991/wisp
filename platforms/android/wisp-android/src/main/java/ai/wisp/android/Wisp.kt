package ai.wisp.android

import com.sun.jna.Pointer
import com.sun.jna.ptr.DoubleByReference
import org.json.JSONArray
import org.json.JSONObject
import java.nio.ByteBuffer

/**
 * One live Wisp instance: a document plus the simulation state it drives.
 *
 * **Single-threaded by contract** (`platforms/wisp.h`): the instance remembers the
 * thread that created it and every call must come from that thread. UI code calls
 * it from the main thread; a JVM test calls it from the test thread. [close] is
 * idempotent and atomic, so a racing teardown cannot double-free the handle.
 */
class Wisp private constructor(
    handle: Pointer,
    val artboardWidth: Double,
    val artboardHeight: Double,
    private val owner: Thread,
) {

    companion object {
        const val FIT_CONTAIN = 0
        const val FIT_COVER = 1

        /** Largest dimension accepted by `wisp_render_rgba` (contract revision 2+). */
        const val MAX_DIMENSION = 16384

        /** Engine and document-format version, e.g. `"0.1.8"`. */
        fun version(): String = WispNative.version()

        /** C ABI contract revision the loaded library implements. */
        fun abiRevision(): Int = WispNative.abiRevision()

        /**
         * Parse and validate [json] and create an instance.
         * @throws WispException when the library is not contract revision 4, or the
         *   document has errors (the message carries the engine's diagnostics).
         */
        fun create(json: String, seed: Int = 1): Wisp {
            requireABIRevision(WispNative.abiRevision())
            rejectNul("document", json)
            val handle = WispNative.library.wisp_create(json, seed)
                ?: throw WispException("document rejected:\n" + WispNative.lastError())
            return Wisp(
                handle,
                WispNative.library.wisp_artboard_width(handle),
                WispNative.library.wisp_artboard_height(handle),
                Thread.currentThread(),
            )
        }

        internal fun requireABIRevision(actual: Int) {
            if (actual != WispNative.EXPECTED_ABI_REVISION) {
                throw WispException(
                    "libwisp_ffi.so implements C ABI revision $actual but this library requires " +
                        "revision ${WispNative.EXPECTED_ABI_REVISION}; ship matching " +
                        "jniLibs/<abi>/libwisp_ffi.so files.",
                )
            }
        }

        private fun rejectNul(label: String, value: String) {
            if (value.indexOf('\u0000') >= 0) {
                throw WispException("$label contains a NUL character; JNA would truncate it")
            }
        }
    }

    /** Guarded by [lock]; `null` means closed. */
    private var handle: Pointer? = handle
    private val lock = Any()

    private val lib get() = WispNative.library

    val isAlive: Boolean get() = synchronized(lock) { handle != null }

    /** Whether the engine can stay at rest until its next input or pointer event. */
    val isSettled: Boolean get() = withHandleR(false) { lib.wisp_is_settled(it) != 0 }

    /** Step the simulation by [dt] seconds (SPEC §7). Values above 0.25 are clamped by the engine. */
    fun advance(dt: Double) = withHandle { lib.wisp_advance(it, dt.coerceIn(0.0, 0.25)) }

    fun pointerMove(x: Double, y: Double) {
        if (!x.isFinite() || !y.isFinite()) return
        withHandle { lib.wisp_pointer_move(it, x, y) }
    }

    fun pointerDown(x: Double, y: Double) {
        if (!x.isFinite() || !y.isFinite()) return
        withHandle { lib.wisp_pointer_down(it, x, y) }
    }

    fun pointerUp(x: Double, y: Double) {
        if (!x.isFinite() || !y.isFinite()) return
        withHandle { lib.wisp_pointer_up(it, x, y) }
    }
    fun pointerLeave() = withHandle { lib.wisp_pointer_leave(it) }

    /**
     * Cancel a press in progress (a stolen gesture: the system took the touch). Clears
     * `pointer.down` and the pressed targets with **no** `pointerup`/`click` and without
     * moving the pointer or changing presence/velocity (SPEC 0.1.9, contract revision 3).
     */
    fun pointerCancel() = withHandle { lib.wisp_pointer_cancel(it) }

    /** @return false for a non-finite value, an unknown input, or a closed instance. */
    fun setNumber(name: String, value: Double): Boolean {
        if (!value.isFinite() || name.indexOf('\u0000') >= 0) return false
        return withHandleR(false) { lib.wisp_set_number(it, name, value) != 0 }
    }

    fun setBool(name: String, value: Boolean): Boolean {
        if (name.indexOf('\u0000') >= 0) return false
        return withHandleR(false) { lib.wisp_set_bool(it, name, if (value) 1 else 0) != 0 }
    }

    /** @return false for an unknown or mistyped input, or a closed instance. */
    fun setString(name: String, value: String): Boolean {
        if (name.indexOf('\u0000') >= 0) return false
        // The spec strips NUL, which cannot be passed through a C string.
        val text = value.replace("\u0000", "")
        return withHandleR(false) { lib.wisp_set_string(it, name, text) != 0 }
    }

    fun fire(name: String): Boolean {
        if (name.indexOf('\u0000') >= 0) return false
        return withHandleR(false) { lib.wisp_fire(it, name) != 0 }
    }

    /** layer name → current state name. */
    fun states(): Map<String, String> {
        val json = withHandleR("{}") { WispNative.readString(lib.wisp_states_json(it)) }
        val out = LinkedHashMap<String, String>()
        runCatching {
            val obj = JSONObject(json)
            for (key in obj.keys()) out[key] = obj.optString(key)
        }
        return out
    }

    /** Property value as JSON text (`"null"` when the path is unknown). */
    fun valueJson(path: String): String {
        if (path.indexOf('\u0000') >= 0) return "null"
        return withHandleR("null") { WispNative.readString(lib.wisp_value_json(it, path)) }
    }

    /** The display list of the latest advance, as JSON (SPEC §8). */
    fun displayListJson(): String = withHandleR("null") { WispNative.readString(lib.wisp_display_list_json(it)) }

    /**
     * Events emitted since the previous drain, with every field the runtime reports
     * (`event`: name/data; `statechange`: layer/from/to; `input`: name/value).
     */
    fun drainEvents(): List<WispEvent> {
        val json = withHandleR("[]") { WispNative.readString(lib.wisp_drain_events_json(it)) }
        val out = ArrayList<WispEvent>()
        runCatching {
            val array = JSONArray(json)
            for (i in 0 until array.length()) {
                val o = array.optJSONObject(i) ?: continue
                out += WispEvent(
                    type = o.optString("type"),
                    name = o.nullableString("name"),
                    data = o.opt("data")?.let { if (it == JSONObject.NULL) null else it.toString() },
                    time = o.optDouble("time", 0.0),
                    layer = o.nullableString("layer"),
                    from = o.nullableString("from"),
                    to = o.nullableString("to"),
                    value = o.opt("value")?.let { if (it == JSONObject.NULL) null else it.toString() },
                    rawJson = o.toString(),
                )
            }
        }
        return out
    }

    /**
     * Rasterize the latest frame into [out] (RGBA, premultiplied, `width * 4` bytes per row).
     *
     * Every argument is checked before the native call — a short or heap-backed buffer
     * would otherwise let the engine write past the end of it (review finding #1). The
     * buffer must be **direct** and hold at least `width * height * 4` bytes from its
     * current position; the same length is passed to the engine as `out_len`.
     *
     * @return false when any argument is invalid or the instance is closed.
     */
    fun renderRgba(
        out: ByteBuffer,
        width: Int,
        height: Int,
        fit: Int = FIT_CONTAIN,
        clearRgba: Int = 0x00000000,
    ): Boolean {
        val problem = checkRenderArgs(out, width, height, fit)
        if (problem != null) return false
        val stride = width.toLong() * 4L
        val need = stride * height.toLong()
        return withHandleR(false) {
            lib.wisp_render_rgba(it, out, need, width, height, stride.toInt(), fit, clearRgba) != 0
        }
    }

    /** Map a point in the [renderRgba] view back to artboard coordinates (for touch). */
    fun viewToArtboard(viewX: Double, viewY: Double, width: Int, height: Int, fit: Int = FIT_CONTAIN): FloatArray {
        val ox = DoubleByReference(0.0)
        val oy = DoubleByReference(0.0)
        val ok = withHandleR(0) {
            lib.wisp_view_to_artboard(it, width.coerceAtLeast(0), height.coerceAtLeast(0), fit, viewX, viewY, ox, oy)
        }
        return if (ok != 0) floatArrayOf(ox.value.toFloat(), oy.value.toFloat())
        else floatArrayOf(viewX.toFloat(), viewY.toFloat())
    }

    /**
     * Release the native instance. Idempotent and safe from a racing teardown.
     *
     * Ownership is checked **before** the handle is cleared: an off-thread close throws and
     * leaves the instance intact for the owner to destroy, instead of nulling the handle and
     * leaking the native side.
     */
    fun close() {
        checkOwner()
        val doomed: Pointer?
        synchronized(lock) {
            doomed = handle
            handle = null
        }
        if (doomed != null) lib.wisp_destroy(doomed)
    }

    // ───────────────────────── internals ─────────────────────────

    private inline fun withHandle(block: (Pointer) -> Unit) {
        val h = handleForCall() ?: return
        block(h)
    }

    private inline fun <T> withHandleR(fallback: T, block: (Pointer) -> T): T {
        val h = handleForCall() ?: return fallback
        return block(h)
    }

    private fun handleForCall(): Pointer? {
        checkOwner()
        return synchronized(lock) { handle }
    }

    /** `wisp.h`: one thread at a time — enforced, not assumed (review finding #2). */
    private fun checkOwner() = ThreadGuard.checkOwner(owner)

    private fun JSONObject.nullableString(key: String): String? =
        if (!has(key) || isNull(key)) null else optString(key).ifEmpty { null }

    /** Pure validation, kept separate so it is unit-testable without JNA. */
    internal fun checkRenderArgs(out: ByteBuffer?, width: Int, height: Int, fit: Int): String? =
        RenderCheck.problem(out, width, height, fit)
}

/** Argument validation shared by [Wisp.renderRgba] and its unit tests. */
internal object RenderCheck {
    fun problem(out: ByteBuffer?, width: Int, height: Int, fit: Int): String? {
        if (out == null) return "buffer is null"
        if (!out.isDirect) return "buffer must be a direct ByteBuffer (JNA passes the address)"
        if (width <= 0 || height <= 0) return "width and height must be > 0 (got ${width}x$height)"
        if (width > Wisp.MAX_DIMENSION || height > Wisp.MAX_DIMENSION) {
            return "width and height must be <= ${Wisp.MAX_DIMENSION} (got ${width}x$height)"
        }
        if (fit != Wisp.FIT_CONTAIN && fit != Wisp.FIT_COVER) return "fit must be 0 (contain) or 1 (cover)"
        val stride = width.toLong() * 4L
        if (stride > Int.MAX_VALUE) return "row stride ${stride}B exceeds Int.MAX_VALUE"
        val need = stride * height.toLong()
        if (need > out.remaining().toLong()) {
            return "buffer holds ${out.remaining()}B but ${width}x$height RGBA needs ${need}B"
        }
        return null
    }
}

/**
 * A Wisp event (SPEC §9): `event`, `statechange` or `input`.
 *
 * [rawJson] keeps the engine's full object so a host can read fields this class
 * does not model yet.
 */
data class WispEvent(
    val type: String,
    val name: String? = null,
    val data: String? = null,
    val time: Double = 0.0,
    /** `statechange`: the layer name. */
    val layer: String? = null,
    /** `statechange`: the state being left. */
    val from: String? = null,
    /** `statechange`: the state being entered. */
    val to: String? = null,
    /** `input`: the new value, as JSON text. */
    val value: String? = null,
    val rawJson: String? = null,
)

/** A document that failed to parse, or a library that does not match the contract. */
class WispException(message: String) : RuntimeException(message)

/**
 * Single-thread contract enforcement (`platforms/wisp.h`: "an instance is not thread-safe;
 * call it from one thread at a time"). Pure so it is unit-tested on the JVM.
 */
internal object ThreadGuard {
    fun checkOwner(owner: Thread, caller: Thread = Thread.currentThread()) {
        check(caller === owner) {
            "Wisp instances are single-threaded: created on ${owner.name}, called on " +
                caller.name + ". Post work to the creating thread."
        }
    }
}
