# Android 网页壳（WebView）设计 · 现行方案

> 2026-12-12 拍板：手机端不做原生重写，用 WebView 壳加载现有站点。
> 代码：`android/`（Kotlin，单 Activity，~2.7 MB APK）。
> 站点本身已有移动端布局：`WorkspaceShell.tsx` 在 `md` 以下隐藏侧栏、显示底部 5 tab。

## 形态

| 项 | 值 |
| --- | --- |
| 包名 | `com.inlands.mtf` |
| minSdk / targetSdk | 26 / 35 |
| 入口 | `MainActivity`（单 Activity，无 Compose，最小依赖） |
| 依赖 | activity-ktx、core-ktx、swiperefreshlayout |
| 站点地址 | 默认 `http://127.0.0.1:8787`（调试用 `adb reverse`），可保存到 SharedPreferences，也可用 `--es url` 覆盖 |

## 已实现的壳能力

- **沉浸式**：edge-to-edge + `WindowInsets` 顶/底 padding（刘海、手势条、键盘都不挡内容），状态栏/导航栏深色浅字。
- **加载反馈**：顶部 3dp 粉色进度条；下拉刷新（`SwipeRefreshLayout`，滚到顶才触发）。
- **错误页**：深色错误页（中文），显示错误码 + 地址，两个按钮「重试」「换个服务器地址」；改地址存本地，立刻重载。
- **返回键**：先关错误页 → 再 `WebView.goBack()` → 最后才退出 App。
- **外链**：站内 host（含 `auth.mtf.mom`）留在 WebView，其它 `http(s)` 交给系统浏览器；`mailto:`/`intent:` 走系统。
- **新窗口**：`target="_blank"` / `window.open` 临时 WebView 兜住 URL 后在当前页面打开。
- **上传**：`onShowFileChooser` → `ActivityResultContracts`，头像/图片上传可用。
- **下载**：`DownloadManager` 落 `Downloads/`，带 Cookie 与 UA。
- **会话**：`CookieManager` 接受 cookie + 三方 cookie，`onPause`/`onPageFinished` flush，冷启动不掉登录。
- **进程回收**：`onRenderProcessGone` 自动 `recreate()`，不会白屏。

## 构建 / 安装

```powershell
# 本机：JAVA_HOME 指向的是 JRE，gradle.properties 里已写 org.gradle.java.home=JDK17
$g = "C:\Users\JDSM\.gradle\wrapper\dists\gradle-8.10.2-bin\a04bxjujx95o3nb99gddekhwo\gradle-8.10.2\bin\gradle.bat"
& $g -p C:\dsh\transgender-inlands-v1\android assembleDebug
& C:\platform-tools\adb.exe install -r C:\dsh\transgender-inlands-v1\android\app\build\outputs\apk\debug\app-debug.apk
```

调试连站点：

```powershell
adb reverse tcp:8787 tcp:8787     # 手机 127.0.0.1:8787 → 电脑 8787
adb shell am start -n com.inlands.mtf/.MainActivity
```

正式使用：错误页「换个服务器地址」填站点域名（或改 `DEFAULT_BASE_URL` 重新打包）。

## 图标

`tools/make_icons.py` 从 `public/logo.png` 生成全部密度图标 + 自适应图标前景层（PIL）。
改 logo 后重跑即可。

## 已知边界

- 站点必须可达：电脑上 `docker compose up -d`（WSL 里的 docker，WSL 空闲会被回收，需要常驻会话）。
- WebView 内核跟随系统 Chrome，太老的机器（WebView < 100）MUI 新特性可能退化。
- 不是 PWA，没有离线能力；断网只显示错误页。
