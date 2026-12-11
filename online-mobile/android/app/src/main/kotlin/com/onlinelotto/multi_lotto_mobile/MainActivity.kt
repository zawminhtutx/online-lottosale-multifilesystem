package com.onlinelotto.multi_lotto_mobile

import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import android.speech.tts.TextToSpeech
import java.util.Locale

class MainActivity : FlutterActivity() {
    private var speech: TextToSpeech? = null
    private var ready = false

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        speech = TextToSpeech(this) { status ->
            if (status == TextToSpeech.SUCCESS) {
                val engine = speech
                if (engine != null) {
                    val language = Locale("my", "MM")
                    ready = engine.isLanguageAvailable(language) >= TextToSpeech.LANG_AVAILABLE &&
                        engine.setLanguage(language) >= TextToSpeech.LANG_AVAILABLE
                }
            }
        }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "lotto/card_voice").setMethodCallHandler { call, result ->
            when (call.method) {
                "speak" -> {
                    val text = call.argument<String>("text")
                    if (!ready || text.isNullOrBlank()) result.success(false)
                    else result.success(speech?.speak(text, TextToSpeech.QUEUE_ADD, null, java.util.UUID.randomUUID().toString()) == TextToSpeech.SUCCESS)
                }
                "stop" -> { speech?.stop(); result.success(null) }
                else -> result.notImplemented()
            }
        }
    }

    override fun onDestroy() {
        speech?.stop()
        speech?.shutdown()
        speech = null
        super.onDestroy()
    }
}
