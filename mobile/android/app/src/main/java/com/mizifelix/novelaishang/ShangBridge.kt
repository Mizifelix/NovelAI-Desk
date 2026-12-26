package com.mizifelix.novelaishang

import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.graphics.Color
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

class ShangBridge(private val activity: Activity, private val webView: WebView, private val root: View) {
    private val client = OkHttpClient.Builder()
        .followRedirects(false)
        .retryOnConnectionFailure(false)
        .readTimeout(5, TimeUnit.MINUTES)
        .writeTimeout(2, TimeUnit.MINUTES)
        .build()
    private val calls = ConcurrentHashMap<String, Call>()

    private fun failure(error: Exception) = JSONObject().put("error", error.javaClass.simpleName)

    private fun respond(id: String, result: JSONObject) {
        val args = JSONObject.quote(id) + "," + JSONObject.quote(result.toString())
        webView.post {
            if (webView.isAttachedToWindow) {
                webView.evaluateJavascript("window.__shangHttpCallback($args)", null)
            }
        }
    }

    @JavascriptInterface
    fun httpRequest(reqId: String, payloadJson: String) {
        try {
            val payload = JSONObject(payloadJson)
            val url = payload.getString("url")
            require(url.startsWith("https://", true) || url.startsWith("http://", true))
            val request = Request.Builder().url(url.toHttpUrl())
            payload.optJSONObject("headers")?.let { headers ->
                headers.keys().forEach { key -> request.header(key, headers.getString(key)) }
            }
            val method = payload.getString("method").uppercase()
            require(method in setOf("GET", "POST", "PUT", "DELETE"))
            val body = when {
                payload.has("bodyBase64") -> Base64.decode(payload.getString("bodyBase64"), Base64.DEFAULT)
                payload.has("body") -> payload.getString("body").toByteArray(Charsets.UTF_8)
                method == "POST" || method == "PUT" -> ByteArray(0)
                else -> null
            }
            val binary = payload.optString("responseType") == "base64"
            val call = client.newCall(request.method(method, body?.toRequestBody()).build())
            require(calls.putIfAbsent(reqId, call) == null)
            // OkHttp's dispatcher runs I/O, response decoding and JSON assembly off the UI thread.
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    calls.remove(reqId)
                    respond(reqId, failure(e))
                }

                override fun onResponse(call: Call, response: Response) {
                    val result = try {
                        response.use {
                            val content = checkNotNull(it.body)
                            val data = if (binary) {
                                Base64.encodeToString(content.bytes(), Base64.NO_WRAP)
                            } else content.string()
                            JSONObject()
                                .put("status", it.code)
                                .put("headers", JSONObject(it.headers.toMultimap()))
                                .put("body", data)
                        }
                    } catch (e: IOException) {
                        failure(e)
                    } finally {
                        calls.remove(reqId)
                    }
                    respond(reqId, result)
                }
            })
        } catch (e: Exception) {
            respond(reqId, failure(e))
        }
    }

    @JavascriptInterface
    fun cancelRequest(reqId: String) {
        calls[reqId]?.cancel()
    }

    fun close() {
        client.dispatcher.cancelAll()
    }

    private fun imageOperation(filename: String, base64Data: String, write: (String, ByteArray) -> Unit): String {
        return try {
            val name = filename.substringBeforeLast('.').replace(Regex("""[^\p{L}\p{N}._ -]"""), "_").take(60)
            val bytes = Base64.decode(base64Data.substringAfter("base64,"), Base64.DEFAULT)
            write("$name.png", bytes)
            JSONObject().put("ok", true).toString()
        } catch (e: Exception) {
            failure(e).toString()
        }
    }

    @JavascriptInterface
    fun saveToGallery(filename: String, base64Data: String): String = imageOperation(filename, base64Data) { name, bytes ->
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = activity.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, name)
                put(MediaStore.Images.Media.MIME_TYPE, "image/png")
                put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/NovelAI-Shang/")
                put(MediaStore.Images.Media.IS_PENDING, 1)
            }
            val uri = checkNotNull(resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values))
            try {
                checkNotNull(resolver.openOutputStream(uri)).use { it.write(bytes) }
                values.clear()
                values.put(MediaStore.Images.Media.IS_PENDING, 0)
                check(resolver.update(uri, values, null, null) == 1)
            } catch (e: Exception) {
                resolver.delete(uri, null, null)
                throw e
            }
        } else {
            val dir = checkNotNull(activity.getExternalFilesDir(Environment.DIRECTORY_PICTURES))
            val file = File.createTempFile("img-" + name.removeSuffix(".png"), ".png", dir)
            file.writeBytes(bytes)
            MediaScannerConnection.scanFile(activity, arrayOf(file.absolutePath), arrayOf("image/png"), null)
        }
    }

    @JavascriptInterface
    fun shareImage(filename: String, base64Data: String): String = imageOperation(filename, base64Data) { name, bytes ->
        val dir = File(activity.cacheDir, "shared")
        dir.mkdirs()
        val file = File.createTempFile("img-" + name.removeSuffix(".png"), ".png", dir)
        file.writeBytes(bytes)
        val uri = FileProvider.getUriForFile(activity, activity.packageName + ".files", file)
        val share = Intent(Intent.ACTION_SEND).apply {
            type = "image/png"
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        webView.post { activity.startActivity(Intent.createChooser(share, null)) }
    }

    @JavascriptInterface
    fun setSystemBars(isDark: Boolean) {
        webView.post {
            root.setBackgroundColor(Color.parseColor(if (isDark) "#12141d" else "#f8f6f1"))
            WindowCompat.getInsetsController(activity.window, root).apply {
                isAppearanceLightStatusBars = !isDark
                isAppearanceLightNavigationBars = !isDark
            }
        }
    }

    @JavascriptInterface
    fun getAppInfo(): String = JSONObject()
        .put("standalone", true)
        .put("platform", "android")
        .put("version", BuildConfig.VERSION_NAME)
        .put("sdk", Build.VERSION.SDK_INT)
        .toString()
}
