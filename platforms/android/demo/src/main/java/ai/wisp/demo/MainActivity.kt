package ai.wisp.demo

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import ai.wisp.android.WispView
import java.util.Locale

/**
 * Full-screen Wisp demo: one document from assets, a row of buttons that fire the
 * baby's triggers, and a status line with the current layer states plus the mean
 * frame time of advance + render + blit.
 *
 * Nothing here draws: the picture on screen is the document.
 */
class MainActivity : Activity() {

    private lateinit var wisp: WispView
    private lateinit var status: TextView
    private var docButton: Button? = null

    private val triggers = listOf("cry", "love", "no", "flail", "laugh", "surprise", "calm")

    /** Two documents prove the platform, not just one: the baby (vector) and the weather widget (text). */
    private data class Showcase(val asset: String, val label: String)

    private val shows = listOf(Showcase("baby.wisp.json", "baby"), Showcase("weather.wisp.json", "weather"))
    private var show = 0

    private val ticker = Handler(Looper.getMainLooper())
    private val updateStatus = object : Runnable {
        override fun run() {
            status.text = String.format(
                Locale.US,
                "%s  ·  %.2f ms/frame %dx%d @ %d frames",
                wisp.states().entries.joinToString(" ") { "${it.key}=${it.value}" },
                wisp.frameTimeMs,
                wisp.renderWidth,
                wisp.renderHeight,
                wisp.frameCount,
            )
            ticker.postDelayed(this, 500)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = FrameLayout(this)

        wisp = WispView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            eventListener = { event ->
                if (event.type == "event" && event.name != null) {
                    // Trace for logcat: adb logcat -s WispDemo
                    android.util.Log.d("WispDemo", "event ${event.name} at ${event.time}")
                }
            }
        }
        root.addView(wisp)

        // Buttons: one per trigger in the document.
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8), dp(8), dp(8), dp(8))
            setBackgroundColor(0xCC101318.toInt())
        }
        for (name in triggers) {
            row.addView(
                Button(this).apply {
                    text = name
                    isAllCaps = false
                    setTextColor(Color.WHITE)
                    backgroundTintList = android.content.res.ColorStateList.valueOf(0xFF2B3550.toInt())
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                    ).apply { marginEnd = dp(6) }
                    setOnClickListener { wisp.fire(name) }
                },
            )
        }
        val scroller = HorizontalScrollView(this).apply { addView(row) }

        // Document switcher, pinned top-right so it is always reachable (baby ⇄ weather).
        val docButton = Button(this).apply {
            text = "→ weather"
            isAllCaps = false
            textSize = 12f
            setTextColor(Color.WHITE)
            backgroundTintList = android.content.res.ColorStateList.valueOf(0xFF3D4A63.toInt())
            setPadding(dp(12), dp(2), dp(12), dp(2))
            setOnClickListener { loadShow((show + 1) % shows.size) }
        }
        this.docButton = docButton
        root.addView(
            docButton,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP or Gravity.END,
            ).apply { topMargin = dp(86) },
        )
        root.addView(
            scroller,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP,
            ),
        )

        status = TextView(this).apply {
            setTextColor(0xFFB9C6E6.toInt())
            textSize = 12f
            setPadding(dp(10), dp(6), dp(10), dp(6))
            setBackgroundColor(0xCC101318.toInt())
        }
        root.addView(
            status,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM,
            ),
        )

        // Tap the status line to pause/resume: handy on an emulator with no debugger.
        status.setOnClickListener { wisp.togglePlayPause() }

        setContentView(root)

        loadShow(0)
        // loadDocument() already starts paused when the system asks for reduced motion;
        // only ask for playback when animations are allowed (review finding #10).
        if (wisp.systemAnimationsEnabled) wisp.play()
        ticker.post(updateStatus)
    }

    /** Load showcase [index] and give the weather widget a plausible reading. */
    private fun loadShow(index: Int) {
        show = index
        val s = shows[index]
        wisp.loadAsset(s.asset)
        if (s.asset.startsWith("weather")) {
            wisp.setNumber("temp", 21.0)
            wisp.setNumber("condition", 1.0)
            wisp.setBool("night", false)
            wisp.fire("refresh")
        }
        if (wisp.systemAnimationsEnabled) wisp.play()
        docButton?.text = "→ " + shows[(index + 1) % shows.size].label
        ticker.removeCallbacks(updateStatus)
        ticker.post(updateStatus)
    }

    override fun onPause() {
        super.onPause()
        ticker.removeCallbacks(updateStatus)
        wisp.onAppBackgrounded()
    }

    override fun onResume() {
        super.onResume()
        // Android calls onResume right after onCreate; honour reduced motion here too,
        // otherwise the launch check is pointless (re-review #10).
        if (wisp.systemAnimationsEnabled) wisp.play()
        ticker.removeCallbacks(updateStatus)
        ticker.post(updateStatus)
    }

    override fun onDestroy() {
        ticker.removeCallbacks(updateStatus)
        wisp.release()
        super.onDestroy()
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()
}
