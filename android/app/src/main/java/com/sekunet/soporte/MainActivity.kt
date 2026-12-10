package com.sekunet.soporte

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsControllerCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : AppCompatActivity() {

    companion object {
        private const val SUPABASE_URL = "https://kzcyxeracvfxynddyjld.supabase.co"
        private const val SUPABASE_ANON_KEY =
            "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt6Y3l4ZXJhY3ZmeHluZGR5amxkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU1MTE5NTQsImV4cCI6MjA5MTA4Nzk1NH0.DvEnK-g5rMxzFec4Fl3rJ5VDYVJ7-ua9ssqf3s-QKtU"
        private const val PREFS = "sekunet_server_prefs"
        private const val KEY_LAST_PUBLIC = "last_public_url"
        private const val KEY_LAST_LAN = "last_lan_url"
        private const val BG_COLOR = 0xFF01081A.toInt()
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var resolveJob: Job? = null

    private lateinit var rootLayout: FrameLayout
    private lateinit var mainWebView: WebView
    private lateinit var splashWebView: WebView

    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var activeBaseUrl: String? = null
    private var splashDismissed = false

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = fileUploadCallback
        fileUploadCallback = null
        if (callback == null) return@registerForActivityResult

        var uris: Array<Uri>? = null
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            val data = result.data!!
            val clipData = data.clipData
            if (clipData != null && clipData.itemCount > 0) {
                uris = Array(clipData.itemCount) { i -> clipData.getItemAt(i).uri }
            } else if (data.data != null) {
                uris = arrayOf(data.data!!)
            }
        }
        callback.onReceiveValue(uris)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, true)
        window.statusBarColor = BG_COLOR
        window.navigationBarColor = BG_COLOR
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        rootLayout = FrameLayout(this).apply {
            setBackgroundColor(BG_COLOR)
        }

        mainWebView = WebView(this).apply {
            setBackgroundColor(BG_COLOR)
            configureWebView(this)
        }

        splashWebView = WebView(this).apply {
            setBackgroundColor(BG_COLOR)
            settings.javaScriptEnabled = true
            settings.allowFileAccess = true
            loadUrl("file:///android_asset/splash.html")
        }

        rootLayout.addView(
            mainWebView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        rootLayout.addView(
            splashWebView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )

        setContentView(rootLayout)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (mainWebView.canGoBack()) {
                    mainWebView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        resolveAndLoadServer()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView(wv: WebView) {
        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(wv, true)

        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            userAgentString = "$userAgentString SekunetAndroidAPK/1.0"
        }

        wv.addJavascriptInterface(object {
            @JavascriptInterface
            fun reconnect() {
                runOnUiThread { resolveAndLoadServer() }
            }
        }, "SekunetNative")

        wv.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileUploadCallback?.onReceiveValue(null)
                fileUploadCallback = filePathCallback
                return try {
                    val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    fileUploadCallback = null
                    false
                }
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                runOnUiThread {
                    if (request == null) return@runOnUiThread
                    val allowed = request.resources
                        .filter { it != PermissionRequest.RESOURCE_VIDEO_CAPTURE }
                        .toTypedArray()
                    if (allowed.isNotEmpty()) {
                        request.grant(allowed)
                    } else {
                        request.deny()
                    }
                }
            }
        }

        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: ""
                if (scheme != "http" && scheme != "https") {
                    return try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                        true
                    } catch (_: Exception) {
                        false
                    }
                }
                val host = uri.host?.lowercase() ?: ""
                val activeHost = activeBaseUrl?.let { Uri.parse(it).host?.lowercase() }
                val isAppHost = (activeHost != null && host == activeHost) ||
                    host.endsWith(".trycloudflare.com") ||
                    host.contains("sekunet") ||
                    host.endsWith(".supabase.co") ||
                    host == "localhost" ||
                    host == "127.0.0.1" ||
                    host.startsWith("10.") ||
                    host.startsWith("192.168.")

                return if (isAppHost) {
                    false
                } else {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                    } catch (_: Exception) {}
                    true
                }
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                CookieManager.getInstance().flush()
                if (url != null && (url.startsWith("http://") || url.startsWith("https://"))) {
                    hideSplashOverlay()
                }
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (request?.isForMainFrame == true) {
                    val desc = error?.description?.toString() ?: "Sin respuesta del servidor"
                    hideSplashOverlay()
                    showOfflineHTML(desc)
                }
            }
        }
    }

    private fun hideSplashOverlay() {
        if (splashDismissed) return
        splashDismissed = true
        splashWebView.postDelayed({
            splashWebView.animate()
                .alpha(0f)
                .setDuration(300)
                .withEndAction {
                    splashWebView.visibility = View.GONE
                }
                .start()
        }, 250)
    }

    private fun showSplashStatus(text: String) {
        val escaped = JSONObject.quote(text)
        splashWebView.evaluateJavascript("window.setSplashStatus && window.setSplashStatus($escaped);", null)
    }

    private fun resolveAndLoadServer() {
        resolveJob?.cancel()
        resolveJob = scope.launch {
            showSplashStatus("Buscando servidor activo...")

            val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
            val cachedPublic = prefs.getString(KEY_LAST_PUBLIC, null)
            val cachedLan = prefs.getString(KEY_LAST_LAN, null)

            val fetched = withContext(Dispatchers.IO) { fetchSupabaseServerUrls() }
            val publicUrl = normalizeUrl(fetched.first ?: cachedPublic)
            val lanUrl = normalizeUrl(fetched.second ?: cachedLan)

            if (fetched.first != null || fetched.second != null) {
                prefs.edit().apply {
                    if (publicUrl != null) putString(KEY_LAST_PUBLIC, publicUrl)
                    if (lanUrl != null) putString(KEY_LAST_LAN, lanUrl)
                    apply()
                }
            }

            // 1. Probar red local Wi-Fi si existe lanUrl
            if (lanUrl != null) {
                showSplashStatus("Verificando red local...")
                val lanOk = withContext(Dispatchers.IO) { probeUrl("$lanUrl/login", 1100) }
                if (lanOk) {
                    activeBaseUrl = lanUrl
                    showSplashStatus("Conectado por red local")
                    mainWebView.loadUrl("$lanUrl/mi-gestion?source=pwa")
                    return@launch
                }
            }

            // 2. Probar túnel público HTTPS
            if (publicUrl != null) {
                showSplashStatus("Conectando por enlace seguro...")
                val pubOk = withContext(Dispatchers.IO) { probeUrl("$publicUrl/login", 4500) }
                if (pubOk) {
                    activeBaseUrl = publicUrl
                    mainWebView.loadUrl("$publicUrl/mi-gestion?source=pwa")
                    return@launch
                }
                // Último intento directo en WebView por si el probe falló por redirección/TLS
                activeBaseUrl = publicUrl
                mainWebView.loadUrl("$publicUrl/mi-gestion?source=pwa")
                return@launch
            }

            hideSplashOverlay()
            showOfflineHTML("No se encontró ninguna URL de servidor publicada en Supabase ni en caché local.")
        }
    }

    private fun fetchSupabaseServerUrls(): Pair<String?, String?> {
        return try {
            val endpoint = "$SUPABASE_URL/rest/v1/sek_app_settings?key=eq.active_app_server&select=value&limit=1"
            val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                connectTimeout = 6000
                readTimeout = 6000
                setRequestProperty("apikey", SUPABASE_ANON_KEY)
                setRequestProperty("Authorization", "Bearer $SUPABASE_ANON_KEY")
            }
            if (conn.responseCode !in 200..299) return Pair(null, null)
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            val arr = JSONArray(body)
            if (arr.length() == 0) return Pair(null, null)
            val rawVal = arr.getJSONObject(0).optString("value", "")
            val parsed = JSONObject(rawVal)
            val pub = normalizeUrl(parsed.optString("url", ""))
            val lan = normalizeUrl(parsed.optString("lanUrl", ""))
            Pair(pub, lan)
        } catch (_: Exception) {
            Pair(null, null)
        }
    }

    private fun probeUrl(target: String, timeoutMs: Int): Boolean {
        return try {
            val conn = (URL(target).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = timeoutMs
                readTimeout = timeoutMs
                requestMethod = "GET"
            }
            val code = conn.responseCode
            conn.disconnect()
            code in 200..399
        } catch (_: Exception) {
            false
        }
    }

    private fun normalizeUrl(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        val trimmed = raw.trim().trimEnd('/')
        return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) trimmed else null
    }

    private fun showOfflineHTML(reason: String) {
        val safeReason = reason
            .replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
        val html = """
            <!DOCTYPE html>
            <html lang="es">
            <head>
              <meta charset="UTF-8" />
              <meta name="viewport" content="width=device-width, initial-scale=1.0" />
              <style>
                * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
                body { background: #01081a; color: #f8fafc; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; }
                .card { width: 100%; max-width: 380px; background: #09132c; border: 1px solid rgba(148,163,184,0.2); border-radius: 24px; padding: 28px 22px; text-align: center; box-shadow: 0 24px 60px rgba(0,0,0,0.65); }
                .badge { display: inline-block; padding: 6px 12px; border-radius: 999px; background: rgba(245,158,11,0.14); color: #fbbf24; font-size: 11px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 14px; }
                h2 { font-size: 19px; font-weight: 800; margin-bottom: 8px; }
                p { font-size: 13px; color: #94a3b8; line-height: 1.5; margin-bottom: 20px; word-break: break-word; }
                button { width: 100%; border: none; border-radius: 14px; padding: 14px 18px; font-size: 14px; font-weight: 800; color: #fff; background: linear-gradient(135deg, #2563eb, #f59e0b); cursor: pointer; }
              </style>
            </head>
            <body>
              <div class="card">
                <div class="badge">Sin conexión al servidor</div>
                <h2>No se pudo conectar con Sekunet</h2>
                <p>Detalle: $safeReason<br/><br/>Verifique que su equipo servidor o túnel esté encendido y vuelva a intentar.</p>
                <button onclick="if(window.SekunetNative){window.SekunetNative.reconnect();}else{location.reload();}">Reconectar ahora</button>
              </div>
            </body>
            </html>
        """.trimIndent()
        mainWebView.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
    }

    override fun onDestroy() {
        resolveJob?.cancel()
        scope.cancel()
        super.onDestroy()
    }
}
