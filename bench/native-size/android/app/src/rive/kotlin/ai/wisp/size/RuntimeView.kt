@file:Suppress("DEPRECATION")

package ai.wisp.size

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import app.rive.runtime.kotlin.RiveAnimationView
import app.rive.runtime.kotlin.core.Rive

fun initializeRuntime(context: Context) {
    Rive.init(context)
}

@Composable
fun RuntimeView(document: ByteArray?, modifier: Modifier) {
    AndroidView(
        factory = { context ->
            RiveAnimationView(context).apply {
                document?.let { setRiveBytes(it) }
            }
        },
        modifier = modifier,
    )
}
