package ai.wisp.android

import com.sun.jna.Library
import com.sun.jna.Native
import com.sun.jna.Pointer
import com.sun.jna.ptr.DoubleByReference
import java.nio.ByteBuffer

/**
 * JNA binding to the Wisp C ABI (`platforms/wisp.h`, contract revision 4).
 *
 * The library is `libwisp_ffi.so`, shipped for `arm64-v8a` and `x86_64` in
 * `src/main/jniLibs/`. Strings are UTF-8; returned `const char*` values are
 * owned by the library and valid until the next call on the same instance, so
 * every accessor is copied out immediately ([WispNative.readString]).
 */
internal interface WispLibrary : Library {
    fun wisp_version(): Pointer

    /** Contract revision of the header the library implements (4 for this binding). */
    fun wisp_abi_revision(): Int

    fun wisp_create(json: String, seed: Int): Pointer?
    fun wisp_destroy(instance: Pointer)
    fun wisp_last_error(): Pointer

    fun wisp_artboard_width(instance: Pointer): Double
    fun wisp_artboard_height(instance: Pointer): Double

    fun wisp_advance(instance: Pointer, dt: Double)

    fun wisp_pointer_move(instance: Pointer, x: Double, y: Double)
    fun wisp_pointer_down(instance: Pointer, x: Double, y: Double)
    fun wisp_pointer_up(instance: Pointer, x: Double, y: Double)
    fun wisp_pointer_leave(instance: Pointer)

    /** Contract revision 3: cancels a press without a `pointerup`/`click` and without moving. */
    fun wisp_pointer_cancel(instance: Pointer)

    fun wisp_set_number(instance: Pointer, name: String, value: Double): Int
    fun wisp_set_bool(instance: Pointer, name: String, value: Int): Int
    fun wisp_set_string(instance: Pointer, name: String, value: String): Int
    fun wisp_fire(instance: Pointer, name: String): Int
    fun wisp_is_settled(instance: Pointer): Int

    fun wisp_states_json(instance: Pointer): Pointer
    fun wisp_drain_events_json(instance: Pointer): Pointer
    fun wisp_value_json(instance: Pointer, propPath: String): Pointer
    fun wisp_display_list_json(instance: Pointer): Pointer

    /**
     * Contract revision 2 signature: `size_t out_len` after `out`, so the engine
     * can refuse to write past the caller's buffer. `outLen` is passed as a Java
     * `long` (64-bit), which is `size_t` on every ABI we ship (LP64).
     */
    fun wisp_render_rgba(
        instance: Pointer,
        out: ByteBuffer,
        outLen: Long,
        width: Int,
        height: Int,
        stride: Int,
        fit: Int,
        clearRgba: Int,
    ): Int

    /** Contract revision 2 returns int: 1 ok, 0 on a null instance or zero size. */
    fun wisp_view_to_artboard(
        instance: Pointer,
        width: Int,
        height: Int,
        fit: Int,
        viewX: Double,
        viewY: Double,
        outX: DoubleByReference,
        outY: DoubleByReference,
    ): Int
}

/** Loaded once, lazily, so a missing `.so` reports itself at first use. */
internal object WispNative {
    const val LIBRARY_NAME = "wisp_ffi"

    /** The only contract revision this binding speaks; mismatch fails loudly at load. */
    const val EXPECTED_ABI_REVISION = 4

    val library: WispLibrary by lazy {
        Native.load(
            LIBRARY_NAME,
            WispLibrary::class.java,
            // JNA's default charset is the platform one; pin UTF-8 so documents and
            // input names survive a non-UTF-8 locale (and JVM unit tests).
            mapOf(Library.OPTION_STRING_ENCODING to "UTF-8"),
        )
    }

    fun version(): String = readString(library.wisp_version())

    fun abiRevision(): Int = library.wisp_abi_revision()

    fun lastError(): String = readString(library.wisp_last_error())

    /** Copies a NUL-terminated UTF-8 `const char*` out of native memory now. */
    fun readString(pointer: Pointer?): String = if (pointer == null) "" else pointer.getString(0, "UTF-8")
}
