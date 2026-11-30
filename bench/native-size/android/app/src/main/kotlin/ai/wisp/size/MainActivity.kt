package ai.wisp.size

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        initializeRuntime(this)
        val input = filesDir.resolve("document")
        val document = if (input.isFile) input.readBytes() else null
        setContent {
            Box(Modifier.fillMaxSize()) {
                RuntimeView(document, Modifier.fillMaxSize())
            }
        }
    }
}
