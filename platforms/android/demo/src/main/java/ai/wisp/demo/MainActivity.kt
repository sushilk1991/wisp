package ai.wisp.demo

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import ai.wisp.android.WispView
import java.util.Locale

/**
 * Plays bundled documents and exposes their controls, state and frame timing.
 */
class MainActivity : Activity() {

    private lateinit var wisp: WispView
    private lateinit var status: TextView
    private lateinit var docButton: Button
    private lateinit var actionButton: Button
    private lateinit var moodControls: HorizontalScrollView

    private val triggers = listOf("cry", "love", "no", "flail", "laugh", "surprise", "calm")

    private enum class Showcase(val asset: String, val label: String) {
        Baby("baby.wisp.json", "baby"),
        Weather("weather.wisp.json", "weather"),
        Toggle("toggle.wisp.json", "toggle"),
        Text("runtime-text.wisp.json", "text"),
    }

    private var show = Showcase.Baby
    private var states: Map<String, String> = emptyMap()
    private var settled = false
    private var restResult: String? = null
    private var restCheck: Runnable? = null
    private var timingCount = 0
    private var timingTotal = 0.0
    private var timing: String? = null
    private var timingWidth = 0
    private var timingHeight = 0

    private val ticker = Handler(Looper.getMainLooper())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = FrameLayout(this)

        wisp = WispView(this).apply {
            contentDescription = "Wisp animation"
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
            statesListener = {
                states = it
                renderStatus()
            }
            frameListener = ::recordFrame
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
        moodControls = HorizontalScrollView(this).apply { addView(row) }

        // Keep the document selector clear of the Baby mood controls.
        docButton = Button(this).apply {
            isAllCaps = false
            textSize = 12f
            setTextColor(Color.WHITE)
            backgroundTintList = android.content.res.ColorStateList.valueOf(0xFF3D4A63.toInt())
            setPadding(dp(12), dp(2), dp(12), dp(2))
            setOnClickListener { loadShow(nextShow()) }
        }
        root.addView(
            docButton,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP or Gravity.END,
            ).apply { topMargin = dp(86) },
        )
        root.addView(
            moodControls,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP,
            ),
        )

        actionButton = Button(this).apply {
            isAllCaps = false
            textSize = 12f
            setOnClickListener {
                when (show) {
                    Showcase.Toggle -> measureRest()
                    Showcase.Text -> wisp.setString("title", "Hello, Wisp!")
                    else -> Unit
                }
            }
        }
        root.addView(
            actionButton,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP or Gravity.END,
            ).apply { topMargin = dp(138) },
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

        loadShow(Showcase.Baby)
    }

    private fun nextShow() = Showcase.entries[(show.ordinal + 1) % Showcase.entries.size]

    private fun loadShow(selected: Showcase) {
        clearRestCheck()
        show = selected
        states = emptyMap()
        settled = false
        restResult = null
        resetTiming()
        wisp.loadAsset(show.asset)
        if (show == Showcase.Weather) {
            wisp.setNumber("temp", 21.0)
            wisp.setNumber("condition", 1.0)
            wisp.setBool("night", false)
            wisp.fire("refresh")
        }
        docButton.text = "→ " + nextShow().label
        moodControls.visibility = if (show == Showcase.Baby) View.VISIBLE else View.GONE
        actionButton.visibility = if (show == Showcase.Toggle || show == Showcase.Text) View.VISIBLE else View.GONE
        actionButton.text = if (show == Showcase.Toggle) "Measure 5 seconds at rest" else "Set title"
        renderStatus()
    }

    override fun onPause() {
        super.onPause()
        clearRestCheck()
        wisp.onAppBackgrounded()
    }

    override fun onResume() {
        super.onResume()
        wisp.onAppForegrounded()
        renderStatus()
    }

    override fun onDestroy() {
        clearRestCheck()
        wisp.release()
        super.onDestroy()
    }

    private fun recordFrame(milliseconds: Double) {
        if (settled != wisp.isSettled) {
            settled = wisp.isSettled
            restResult = null
            renderStatus()
        }
        if (show != Showcase.Baby && show != Showcase.Weather) return
        if (timingWidth != wisp.renderWidth || timingHeight != wisp.renderHeight) {
            resetTiming()
            timingWidth = wisp.renderWidth
            timingHeight = wisp.renderHeight
        }
        if (timingCount >= 190) return
        timingCount++
        if (timingCount <= 10) return
        timingTotal += milliseconds
        if (timingCount == 190) {
            timing = String.format(Locale.US, "%.2f ms/frame %d×%d (180 frames)", timingTotal / 180, timingWidth, timingHeight)
            renderStatus()
        }
    }

    private fun resetTiming() {
        timing = null
        timingCount = 0
        timingTotal = 0.0
    }

    private fun measureRest() {
        if (!wisp.isPlaying || !wisp.isSettled || restCheck != null) return
        val callbacks = wisp.frameCallbacksReceived
        val rendered = wisp.framesRendered
        restCheck = Runnable {
            restCheck = null
            restResult = "${wisp.frameCallbacksReceived - callbacks} callbacks, ${wisp.framesRendered - rendered} frames in 5 s"
            renderStatus()
        }.also { ticker.postDelayed(it, 5_000) }
        renderStatus()
    }

    private fun clearRestCheck() {
        restCheck?.let(ticker::removeCallbacks)
        restCheck = null
    }

    private fun renderStatus() {
        val stateLine = states.entries.joinToString(" ") { "${it.key}=${it.value}" }
        val detail = if (show == Showcase.Toggle) {
            restResult ?: if (settled) "Settled" else "Animating"
        } else {
            timing
        }
        status.text = listOfNotNull(stateLine, detail).joinToString("\n")
        actionButton.isEnabled = show != Showcase.Toggle || (settled && restCheck == null)
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()
}
