#!/usr/bin/env python3
"""本地出网中继（仅开发用）

背景：wrangler dev 的 workerd 不认 HTTP(S)_PROXY（只有 wrangler 自己的 HTTP 客户端认），
所以 Worker 里 fetch 出去的请求是直连，被墙的域名（oauth2.googleapis.com 等）会挂 20s 后失败。
这个中继走系统代理把请求转发出去，Worker 侧改用 http://127.0.0.1:8790/<host>/<path> 访问。

用法：py -3 tools/dev-egress-relay.py   （默认 8790，可用 RELAY_PORT 覆盖）
"""
import os
import sys
import json
import urllib.request
import urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("RELAY_PORT", "8790"))
ALLOW_SUFFIX = ("googleapis.com", "google.com", "gstatic.com", "github.com", "twitter.com", "x.com")
HOP = {"host", "connection", "content-length", "accept-encoding", "proxy-connection", "transfer-encoding"}


def detect_proxy():
    """优先环境变量，其次读 Windows 系统代理（Clash 的端口不一定永远是 17897）。"""
    for k in ("HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy", "HTTP_PROXY", "http_proxy"):
        v = os.environ.get(k)
        if v:
            return v
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,
                            r"Software\Microsoft\Windows\CurrentVersion\Internet Settings") as key:
            enabled, _ = winreg.QueryValueEx(key, "ProxyEnable")
            if not enabled:
                return ""
            server, _ = winreg.QueryValueEx(key, "ProxyServer")
            if server and "=" in server:  # 形如 http=127.0.0.1:7890;https=127.0.0.1:7890
                parts = dict(p.split("=", 1) for p in server.split(";") if "=" in p)
                server = parts.get("https") or parts.get("http") or ""
            return "http://" + server if server else ""
    except Exception:
        return ""


PROXY = detect_proxy()
for k in ("HTTPS_PROXY", "https_proxy"):
    if PROXY:
        os.environ[k] = PROXY


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        sys.stderr.write("[relay] " + (fmt % args) + "\n")
        sys.stderr.flush()

    def _handle(self):
        # 路径形如 /oauth2.googleapis.com/token?x=1
        path = self.path[1:]
        host, _, rest = path.partition("/")
        target = "https://" + host + ("/" + rest if rest else "")
        if not any(host == s or host.endswith("." + s) for s in ALLOW_SUFFIX):
            return self._send(403, {"error": "host_not_allowed", "host": host})

        length = int(self.headers.get("content-length") or 0)
        body = self.rfile.read(length) if length else None

        headers = {k: v for k, v in self.headers.items() if k.lower() not in HOP}
        req = urllib.request.Request(target, data=body, headers=headers, method=self.command)
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                data = r.read()
                self._send(r.status, data, r.headers.get("content-type", "application/json"))
        except urllib.error.HTTPError as e:
            data = e.read()
            self._send(e.code, data, e.headers.get("content-type", "application/json"))
        except Exception as e:  # 网络层失败也回 502，让 Worker 侧看到原因
            self._send(502, json.dumps({"error": "relay_failed", "detail": str(e)}).encode(),
                       "application/json")

    def _send(self, status, data, ctype="application/json"):
        if isinstance(data, str):
            data = data.encode()
        self.send_response(status)
        self.send_header("content-type", ctype)
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    do_GET = _handle
    do_POST = _handle


if __name__ == "__main__":
    print(f"[relay] listening on http://127.0.0.1:{PORT} proxy={PROXY or '(none)'}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
