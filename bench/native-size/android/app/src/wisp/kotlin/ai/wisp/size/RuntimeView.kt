package ai.wisp.size

import ai.wisp.android.WispView
import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView

fun initializeRuntime(context: Context) = Unit

@Composable
fun RuntimeView(document: ByteArray?, modifier: Modifier) {
    AndroidView(
        factory = { context ->
            WispView(context).apply {
                document?.let { loadDocument(it.decodeToString()) }
            }
        },
        modifier = modifier,
        onRelease = { it.release() },
    )
}
