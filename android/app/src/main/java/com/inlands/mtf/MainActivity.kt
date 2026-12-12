package com.inlands.mtf

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.webkit.CookieManager
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.OnBackPressedCallback

/**
 * MTF群岛 手机端 = 网页套壳。
 *
 * 调试期：手机通过 USB 连电脑，`adb reverse tcp:8787 tcp:8787` 之后
 * 127.0.0.1:8787 就是电脑上的站点，直接加载即可。
 * 正式期：把 baseUrl 换成站点域名。
 *
 * 可在启动时用 intent extra 覆盖地址：
 *   adb shell am start -n com.inlands.mtf/.MainActivity --es url https://inlands.mtf.mom
 */
class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private lateinit var fileChooserLauncher: ActivityResultLauncher<Intent>

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        fileChooserLauncher = registerForActivityResult(
            ActivityResultContracts.StartActivityForResult(),
        ) { result ->
            val callback = filePathCallback ?: return@registerForActivityResult
            filePathCallback = null
            callback.onReceiveValue(
                WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data),
            )
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#0E1A23"))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                mediaPlaybackRequiresUserGesture = false
                useWideViewPort = true
                loadWithOverviewMode = true
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                // 网址栏已由壳接管，页内不再缩放，纯 App 手感
                setSupportZoom(false)
                builtInZoomControls = false
                userAgentString = "${userAgentString} MtfInlandsAndroid/1.0"
            }
            CookieManager.getInstance().setAcceptCookie(true)

            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest,
                ): Boolean {
                    val url = request.url.toString()
                    if (isInternal(url)) return false
                    // 外链交给系统浏览器
                    runCatching {
                        startActivity(Intent(Intent.ACTION_VIEW, request.url))
                    }
                    return true
                }

                override fun onReceivedError(
                    view: WebView,
                    request: WebResourceRequest,
                    error: android.webkit.WebResourceError,
                ) {
                    if (request.isForMainFrame) {
                        Toast.makeText(
                            this@MainActivity,
                            "连不上站点：确认手机 USB 已连电脑，并执行 adb reverse tcp:8787 tcp:8787",
                            Toast.LENGTH_LONG,
                        ).show()
                    }
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView,
                    filePathCallback: ValueCallback<Array<Uri>>,
                    fileChooserParams: FileChooserParams,
                ): Boolean {
                    this@MainActivity.filePathCallback?.onReceiveValue(null)
                    this@MainActivity.filePathCallback = filePathCallback
                    return try {
                        fileChooserLauncher.launch(fileChooserParams.createIntent())
                        true
                    } catch (_: Exception) {
                        this@MainActivity.filePathCallback = null
                        false
                    }
                }
            }
        }

        setContentView(webView)
        webView.loadUrl(resolveBaseUrl())

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })
    }

    private fun resolveBaseUrl(): String {
        intent?.getStringExtra("url")?.takeIf { it.isNotBlank() }?.let { return it }
        val saved = getSharedPreferences("inlands_web", MODE_PRIVATE)
            .getString("base_url", null)
            ?.takeIf { it.isNotBlank() }
        return saved ?: DEFAULT_BASE_URL
    }

    private fun isInternal(url: String): Boolean {
        val hosts = listOf(
            "http://127.0.0.1:8787",
            "http://localhost:8787",
            "http://10.0.2.2",
            "https://inlands.mtf.mom",
            "https://mtf.mom",
            "https://mtf-auth",
        )
        return hosts.any { url.startsWith(it) }
    }

    override fun onDestroy() {
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        webView.destroy()
        super.onDestroy()
    }

    companion object {
        /** 调试期默认走 USB 反向隧道；正式版改成站点域名即可。 */
        const val DEFAULT_BASE_URL = "http://127.0.0.1:8787"
    }
}
