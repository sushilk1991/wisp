package ai.wisp.android.compose

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import ai.wisp.android.WispEvent
import ai.wisp.android.WispView

/**
 * Thin Compose wrapper around [WispView], lifecycle-aware.
 *
 * ```kotlin
 * Wisp(asset = "baby.wisp.json", modifier = Modifier.fillMaxSize())
 * ```
 *
 * `play = true` (the default) means "play unless the system asks for reduced motion"; pass
 * `play = false` to start paused, or drive it from your own state. Changing `asset`, `json` or
 * `seed` reloads the document. Changing `onEvent`/`onStates` takes effect immediately.
 */
@Composable
fun Wisp(
    modifier: Modifier = Modifier,
    asset: String? = null,
    json: String? = null,
    seed: Int = 1,
    play: Boolean = true,
    /** When true (default), `play` is ignored while the system asks for reduced motion. */
    respectReducedMotion: Boolean = true,
    onEvent: ((WispEvent) -> Unit)? = null,
    onStates: ((Map<String, String>) -> Unit)? = null,
    onReady: ((WispView) -> Unit)? = null,
) {
    val lifecycleOwner = LocalLifecycleOwner.current
    var view by remember { mutableStateOf<WispView?>(null) }

    // Callbacks and flags recompose often; keep the latest without re-creating the view.
    val latestOnEvent by rememberUpdatedState(onEvent)
    val latestOnStates by rememberUpdatedState(onStates)
    val latestOnReady by rememberUpdatedState(onReady)
    val latestPlay by rememberUpdatedState(play)
    val latestRespect by rememberUpdatedState(respectReducedMotion)
    val sourceKey = "${asset ?: ""}\u0000${json ?: ""}\u0000$seed"
    // Which document the view already holds, so the first mount does not load it twice.
    var loadedKey by remember { mutableStateOf<String?>(null) }

    AndroidView(
        modifier = modifier,
        factory = { ctx ->
            WispView(ctx).also { created ->
                created.eventListener = { event -> latestOnEvent?.invoke(event) }
                created.statesListener = { states -> latestOnStates?.invoke(states) }
                when {
                    json != null -> created.loadDocument(json, seed)
                    asset != null -> created.loadAsset(asset, seed)
                }
                loadedKey = sourceKey
                // loadDocument() already respects reduced motion; only force play/pause here
                // when the caller asked for something explicit.
                if (!latestPlay) created.pause()
                view = created
                latestOnReady?.invoke(created)
            }
        },
        update = { created ->
            created.eventListener = { event -> latestOnEvent?.invoke(event) }
            created.statesListener = { states -> latestOnStates?.invoke(states) }
        },
    )

    // Reload only when the source actually changes (factory already loaded the first one).
    LaunchedEffect(sourceKey, view) {
        val v = view ?: return@LaunchedEffect
        if (loadedKey == sourceKey) return@LaunchedEffect
        when {
            json != null -> v.loadDocument(json, seed)
            asset != null -> v.loadAsset(asset, seed)
        }
        loadedKey = sourceKey
        if (!play) v.pause()
    }

    LaunchedEffect(play, respectReducedMotion, view) {
        val v = view ?: return@LaunchedEffect
        val allowed = !respectReducedMotion || v.systemAnimationsEnabled
        if (play && allowed) v.play() else v.pause()
    }

    DisposableEffect(lifecycleOwner, view) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_PAUSE -> view?.onAppBackgrounded() // sends pointerLeave, then stops
                Lifecycle.Event.ON_RESUME -> {
                    view?.let { v ->
                        if (latestPlay && (!latestRespect || v.systemAnimationsEnabled)) v.play() else v.pause()
                        v.onAppForegrounded()
                    }
                }
                Lifecycle.Event.ON_DESTROY -> view?.release()
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            view?.release()
        }
    }
}
