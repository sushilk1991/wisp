package ai.wisp.android

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class NativeStringTest {
    @Test
    fun stringInputRoundTripsThroughNativeEvents() {
        assertEquals(4, Wisp.abiRevision())
        val wisp = Wisp.create(
            """
            {
              "wisp": "0.1",
              "name": "UTF-8 input round trip",
              "artboard": {"width": 10, "height": 10},
              "nodes": [],
              "machine": {
                "inputs": {"title": {"type": "string", "maxLength": 4}},
                "layers": []
              }
            }
            """.trimIndent(),
        )
        try {
            assertFalse(wisp.isSettled)
            wisp.advance(1.0 / 60)
            assertTrue(wisp.isSettled)
            assertFalse(wisp.setString("unknown", "text"))
            assertFalse(wisp.setString("title\u0000suffix", "text"))
            assertTrue(wisp.isSettled)

            assertTrue(wisp.setString("title", "A\u0000😀\nBtail"))
            assertFalse(wisp.isSettled)
            wisp.advance(1.0 / 60)
            val event = wisp.drainEvents().single()
            assertEquals("input", event.type)
            assertEquals("title", event.name)
            assertEquals("A😀\nB", event.value)
            wisp.advance(1.0 / 60)
            assertTrue(wisp.isSettled)
            assertTrue(wisp.setString("title", "A😀\nB"))
            assertTrue(wisp.isSettled)
            assertTrue(wisp.drainEvents().isEmpty())
        } finally {
            wisp.close()
        }
    }
}
