package com.mizifelix.novelaishang

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader

private const val HOME = "https://appassets.androidplatform.net/assets/web/index.html"
private const val CSP = "default-src 'none'; connect-src blob: data:; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' blob: data:; font-src 'self'; base-uri 'none'; form-action 'none'"

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private lateinit var bridge: ShangBridge
    private var selection: ValueCallback<Array<Uri>>? = null

    private val picker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val callback = selection ?: return@registerForActivityResult
        selection = null
        val data = result.data
        val images = if (result.resultCode == RESULT_OK && data != null) {
            val clip = data.clipData
            val uris = if (clip != null) {
                List(clip.itemCount) { clip.getItemAt(it).uri }
            } else {
                listOfNotNull(data.data)
            }
            uris.filterNotNull().filter {
                it.scheme == "content" && it.authority != "$packageName.files" &&
                    contentResolver.getType(it)?.startsWith("image/") == true
            }.toTypedArray()
        } else null
        callback.onReceiveValue(images)
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT < 35) {
            window.statusBarColor = Color.TRANSPARENT
            window.navigationBarColor = Color.TRANSPARENT
        }
        val root = FrameLayout(this)
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val safe = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
            WindowInsetsCompat.CONSUMED
        }
        webView = WebView(this)
        root.addView(webView)
        setContentView(root)

        val assets = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
        }
        // The JS interface belongs to the bundled UI only. No remote documents, frames
        // or scripts; the app's network requests go through OkHttp, never this WebView.
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                !request.isForMainFrame || request.url.toString() != HOME

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                val url = request.url
                if (url.scheme == "https" && url.authority == "appassets.androidplatform.net" &&
                    url.path?.startsWith("/assets/web/") == true
                ) {
                    assets.shouldInterceptRequest(url)?.let { response ->
                        when (url.lastPathSegment?.substringAfterLast('.')) {
                            "js" -> response.mimeType = "application/javascript"
                            "svg" -> response.mimeType = "image/svg+xml"
                        }
                        response.responseHeaders = mapOf("Content-Security-Policy" to CSP)
                        return response
                    }
                }
                return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), null)
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: WebChromeClient.FileChooserParams
            ): Boolean {
                selection?.onReceiveValue(null)
                selection = filePathCallback
                picker.launch(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "image/*"
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE,
                        fileChooserParams.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE)
                })
                return true
            }
        }
        bridge = ShangBridge(this, webView, root)
        webView.addJavascriptInterface(bridge, "ShangAndroid")
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript("!!(window.__shangHandleBack && window.__shangHandleBack())") {
                    if (it != "true") finish()
                }
            }
        })
        webView.loadUrl(HOME)
    }

    override fun onDestroy() {
        selection?.onReceiveValue(null)
        bridge.close()
        webView.removeJavascriptInterface("ShangAndroid")
        (webView.parent as FrameLayout).removeView(webView)
        webView.destroy()
        super.onDestroy()
    }
}
