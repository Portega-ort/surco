package app.surco.local

import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.os.Bundle
import android.util.Log
import androidx.activity.enableEdgeToEdge
import java.io.File

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    installCrashReporter()
    showLastCrash()
  }

  // Diagnóstico temporal: si la app se cierra, guarda el error para mostrarlo al reabrir.
  private fun installCrashReporter() {
    val crashFile = File(filesDir, "ultimo-error.txt")
    val previous = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { thread, e ->
      try {
        crashFile.writeText(
          "Surco ${BuildConfig.VERSION_NAME} · Android ${android.os.Build.VERSION.RELEASE} · " +
            "${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL}\n\n" + Log.getStackTraceString(e)
        )
      } catch (_: Throwable) {}
      previous?.uncaughtException(thread, e)
    }
  }

  private fun showLastCrash() {
    val crashFile = File(filesDir, "ultimo-error.txt")
    if (!crashFile.exists()) return
    val text = crashFile.readText()
    crashFile.delete()
    AlertDialog.Builder(this)
      .setTitle("Surco se cerró la última vez")
      .setMessage("Copia este error y mándaselo a quien te pasó la app:\n\n" + text.take(3000))
      .setPositiveButton("Copiar") { _, _ ->
        val cm = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText("Error de Surco", text))
      }
      .setNegativeButton("Cerrar", null)
      .show()
  }
}
