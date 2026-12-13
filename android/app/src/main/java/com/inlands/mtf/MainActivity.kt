package com.inlands.mtf

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.os.Message
import android.view.View
import android.webkit.CookieManager
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout

/**
 * MTF群岛 手机端 = 网页壳（WebView）。
 *
 * 调试期：手机 USB 连电脑，`adb reverse tcp:8787 tcp:8787` 之后 127.0.0.1:8787
 * 就是电脑上的站点；正式期把地址换成站点域名即可（错误页里也能直接改，存本地）。
 *
 * 也可用 intent extra 覆盖地址：
 *   adb shell am start -n com.inlands.mtf/.MainActivity --es url https://inlands.mtf.mom
 */
class MainActivity : ComponentActivity() {

    private lateinit var root: FrameLayout
    private lateinit var web: WebView
    private lateinit var refresh: SwipeRefreshLayout
    private lateinit var progress: ProgressBar
    private lateinit var errorBox: View
    private lateinit var errorMsg: TextView
    private lateinit var errorHost: TextView
    private lateinit var fileChooserLauncher: ActivityResultLauncher<Intent>

    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var failedUrl: String? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
        setContentView(R.layout.activity_main)
        bindViews()
        applyInsets()
        configureWeb()
        registerFileChooser()
        bindUi()
        load(resolveBaseUrl())
    }

    // ---------------------------------------------------------------- views

    private fun bindViews() {
        root = findViewById(R.id.root)
        web = findViewById(R.id.web)
        refresh = findViewById(R.id.refresh)
        progress = findViewById(R.id.progress)
        errorBox = findViewById(R.id.error_box)
        errorMsg = findViewById(R.id.error_msg)
        errorHost = findViewById(R.id.error_host)
    }

    private fun applyInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            insets
        }
    }

    private fun registerFileChooser() {
        fileChooserLauncher = registerForActivityResult(
            ActivityResultContracts.StartActivityForResult(),
        ) { result ->
            val callback = filePathCallback ?: return@registerForActivityResult
            filePathCallback = null
            callback.onReceiveValue(
                WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data),
            )
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWeb() {
        web.setBackgroundColor(Color.parseColor("#0E1A23"))
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            useWideViewPort = true
            loadWithOverviewMode = true
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            textZoom = 100
            allowFileAccess = false
            allowContentAccess = false
            allowFileAccessFromFileURLs = false
            allowUniversalAccessFromFileURLs = false
            setGeolocationEnabled(false)
            setSupportMultipleWindows(true)
            userAgentString = "$userAgentString MtfInlandsAndroid/1.0"
        }
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(web, true)
        }

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest,
            ): Boolean {
                val uri = request.url
                return when (uri.scheme?.lowercase()) {
                    "http", "https" -> !isInternal(uri)
                    else -> {
                        runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                        true
                    }
                }
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                errorBox.visibility = View.GONE
                progress.progress = 0
                progress.visibility = View.VISIBLE
            }

            override fun onPageFinished(view: WebView, url: String?) {
                progress.visibility = View.GONE
                refresh.isRefreshing = false
                CookieManager.getInstance().flush()
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError,
            ) {
                if (!request.isForMainFrame) return
                showError(request.url.toString(), error.description?.toString())
            }

            /** 证书错误一律拒绝，不给「继续访问」的口子。 */
            override fun onReceivedSslError(
                view: WebView,
                handler: android.webkit.SslErrorHandler,
                error: android.net.http.SslError,
            ) {
                handler.cancel()
                showError(error.url, "证书校验失败：${error.primaryError}")
            }

            override fun onRenderProcessGone(
                view: WebView,
                detail: android.webkit.RenderProcessGoneDetail?,
            ): Boolean {
                Toast.makeText(this@MainActivity, "页面进程被系统回收，正在重载", Toast.LENGTH_SHORT).show()
                recreate()
                return true
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                progress.visibility = if (newProgress >= 100) View.GONE else View.VISIBLE
                progress.progress = newProgress
            }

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

            /** target="_blank" / window.open：站内地址在当前 WebView 打开，外链交系统浏览器。 */
            override fun onCreateWindow(
                view: WebView,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message,
            ): Boolean {
                val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
                val probe = WebView(this@MainActivity)
                probe.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(
                        v: WebView,
                        request: WebResourceRequest,
                    ): Boolean {
                        val uri = request.url
                        probe.destroy()
                        when (uri.scheme?.lowercase()) {
                            "http", "https" -> {
                                if (isInternal(uri)) {
                                    load(uri.toString())
                                } else {
                                    // 外站在壳内打开 = 无地址栏钓鱼面，交给系统浏览器并显示 URL
                                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                                }
                            }
                            else -> runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                        }
                        return true
                    }
                }
                transport.webView = probe
                resultMsg.sendToTarget()
                return true
            }
        }

        web.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            enqueueDownload(url, userAgent, contentDisposition, mimeType)
        }
    }

    private fun bindUi() {
        refresh.setColorSchemeColors(Color.parseColor("#F5A9B8"))
        refresh.setProgressBackgroundColorSchemeColor(Color.parseColor("#13222C"))
        refresh.setOnChildScrollUpCallback { _, _ -> web.scrollY > 0 }
        refresh.setOnRefreshListener {
            failedUrl = null
            errorBox.visibility = View.GONE
            web.reload()
        }

        findViewById<View>(R.id.error_retry).setOnClickListener {
            val target = failedUrl
            errorBox.visibility = View.GONE
            if (target != null) load(target) else web.reload()
        }
        findViewById<View>(R.id.error_change_url).setOnClickListener { askForBaseUrl() }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    errorBox.visibility == View.VISIBLE -> {
                        errorBox.visibility = View.GONE
                        load(resolveBaseUrl())
                    }
                    web.canGoBack() -> web.goBack()
                    else -> {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        })
    }

    // ---------------------------------------------------------------- navigation

    private fun load(url: String) {
        failedUrl = null
        errorBox.visibility = View.GONE
        web.loadUrl(url)
    }

    private fun resolveBaseUrl(): String {
        // 启动参数只接受「https + 本站域名」或「回环调试地址」，
        // 防止任何 App / 浏览器链接把 exported Activity 拉起来加载钓鱼页。
        intent?.getStringExtra("url")?.trim()?.takeIf { it.isNotEmpty() }?.let { raw ->
            if (isAllowedBaseUrl(raw)) return raw
            Toast.makeText(this, "已忽略不安全的启动地址", Toast.LENGTH_SHORT).show()
        }
        val saved = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_BASE_URL, null)
            ?.takeIf { it.isNotBlank() && isAllowedBaseUrl(it) }
        return saved ?: DEFAULT_BASE_URL
    }

    private fun isAllowedBaseUrl(raw: String): Boolean {
        val uri = runCatching { Uri.parse(raw) }.getOrNull() ?: return false
        val host = uri.host?.lowercase() ?: return false
        val scheme = uri.scheme?.lowercase() ?: return false
        if (host == "127.0.0.1" || host == "localhost" || host == "10.0.2.2") return true
        return scheme == "https" && host in PROD_HOSTS
    }

    private fun isInternal(uri: Uri): Boolean {
        val host = uri.host?.lowercase() ?: return false
        if (host == Uri.parse(resolveBaseUrl()).host?.lowercase()) return true
        return host in INTERNAL_HOSTS
    }

    private fun showError(url: String, detail: String?) {
        failedUrl = url
        progress.visibility = View.GONE
        refresh.isRefreshing = false
        errorMsg.text = buildString {
            append(detail ?: "网络请求失败")
            append("\n\n")
            append(url)
        }
        errorHost.text = "调试：USB 连接电脑后执行\nadb reverse tcp:8787 tcp:8787\n\n正式使用请在下方改成站点域名"
        errorBox.visibility = View.VISIBLE
    }

    private fun askForBaseUrl() {
        val input = EditText(this).apply {
            setText(resolveBaseUrl())
            hint = "https://inlands.mtf.mom"
            setSelection(text.length)
            setPadding(48, 32, 48, 32)
        }
        AlertDialog.Builder(this)
            .setTitle("站点地址")
            .setView(input)
            .setPositiveButton("保存并打开") { _, _ ->
                val value = input.text.toString().trim().trimEnd('/')
                if (value.isEmpty()) return@setPositiveButton
                if (!isAllowedBaseUrl(value)) {
                    Toast.makeText(
                        this,
                        "只接受 https 的群岛站点，或本机调试地址（127.0.0.1 / localhost）",
                        Toast.LENGTH_LONG,
                    ).show()
                    return@setPositiveButton
                }
                getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_BASE_URL, value)
                    .apply()
                failedUrl = null
                load(value)
            }
            .setNegativeButton("取消", null)
            .setNeutralButton("恢复默认") { _, _ ->
                getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY_BASE_URL).apply()
                load(DEFAULT_BASE_URL)
            }
            .show()
    }

    // ---------------------------------------------------------------- downloads

    private fun enqueueDownload(
        url: String,
        userAgent: String,
        contentDisposition: String?,
        mimeType: String?,
    ) {
        runCatching {
            val name = URLUtil.guessFileName(url, contentDisposition, mimeType)
            val request = DownloadManager.Request(Uri.parse(url)).apply {
                setMimeType(mimeType)
                addRequestHeader("User-Agent", userAgent)
                addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url) ?: "")
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
            }
            (getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(request)
            Toast.makeText(this, "开始下载：$name", Toast.LENGTH_SHORT).show()
        }.onFailure {
            Toast.makeText(this, "下载失败：${it.message}", Toast.LENGTH_SHORT).show()
        }
    }

    // ---------------------------------------------------------------- lifecycle

    override fun onPause() {
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onDestroy() {
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        web.destroy()
        super.onDestroy()
    }

    companion object {
        private const val PREFS = "inlands_web"
        private const val KEY_BASE_URL = "base_url"

        /** 调试期默认走 USB 反向隧道；正式版在错误页或这里改成站点域名。 */
        const val DEFAULT_BASE_URL = "http://127.0.0.1:8787"

        private val PROD_HOSTS = setOf(
            "inlands.mtf.mom",
            "mtf.mom",
            "auth.mtf.mom",
        )

        private val INTERNAL_HOSTS = PROD_HOSTS + setOf(
            "127.0.0.1",
            "localhost",
            "10.0.2.2",
        )
    }
}
