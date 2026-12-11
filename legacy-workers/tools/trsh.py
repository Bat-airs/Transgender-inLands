#!/usr/bin/env python3
"""transgender-inlands 后台终端的命令行客户端。

设计目标：同一个脚本在 Windows / Linux / macOS / WSL / Git Bash 上都能跑，
不装任何第三方包。所以只用标准库，并按平台挑行编辑方案：

    POSIX 有 readline     -> 直接用它（↑↓历史、Tab补全、Ctrl-R 都白送）
    Windows 有 _pyrepl    -> Python 3.13+ 自带的 REPL 行编辑器
    Windows 只有 msvcrt   -> 退化成「整行读入」，仍然可用，只是没有历史

子命令（管道友好，全部输出纯文本）：

    trsh login                    交互式登录，把会话存进 ~/.transgender-inlands/session.json
    trsh login -u 名 -p 密码       非交互登录（脚本/CI 用；密码也可走环境变量 TRSH_PASS）
    trsh logout                   删掉本地会话
    trsh whoami                   看当前登录身份、服务端和版本号
    trsh version                  版本号 + 全部运行信息（带跨旗）
    trsh exec '命令'               执行一条命令，打印输出
    trsh repl                     交互式终端（默认）
    trsh tail                     跟在网页上做的事（轮询事件流）
    trsh cmds                     列出服务端命令表

约定：
  * 服务地址取 --server / $TRSH_SERVER / 本地会话里存的 / 默认 http://127.0.0.1:8787。
  * 会话文件权限 0600（含登录 token，别让它被同机其它用户读走）。
  * 退出码：0 成功；1 用法错误；2 服务端拒绝（权限/校验）；3 网络或登录失效。
"""

from __future__ import annotations

import argparse
import getpass
import http.cookiejar
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

DEFAULT_SERVER = 'http://127.0.0.1:8787'
SESSION_DIR = os.path.join(os.path.expanduser('~'), '.transgender-inlands')
SESSION_FILE = os.path.join(SESSION_DIR, 'session.json')

EXIT_OK, EXIT_USAGE, EXIT_DENIED, EXIT_NET = 0, 1, 2, 3


# ---------------------------------------------------------------- 颜色与输出

def _use_color(stream) -> bool:
    # 显式的 TRSH_COLOR=always 优先于环境里的 NO_COLOR：
    # NO_COLOR 是「全局别给我上色」的默认，而 TRSH_COLOR 是「这次我就是要颜色」。
    # 没有这一层，在 NO_COLOR=1 的 shell 里就再也没办法看到跨旗的真彩
    # （本机 DSH 会话就是 NO_COLOR=1，实测踩到）。
    if os.environ.get('TRSH_COLOR') == 'always':
        return True
    if os.environ.get('NO_COLOR'):
        return False
    try:
        return bool(stream.isatty())
    except Exception:
        return False


# 行性质 -> ANSI 颜色。c 是空串 = 普通行（用终端默认色）。
# 只在输出是 tty 且没设 NO_COLOR 时上色，管道里输出纯文本。
ANSI = {
    'head': '1;36', 'ok': '32', 'err': '31', 'warn': '33', 'dim': '2',
}

# 后端可以给 `#rrggbb` 当行性质（跨旗五条纹就是这么来的）。
# 用 24 位真彩渲染，色值由服务端给，这里不硬编码旗色 —— 网页终端和命令行
# 永远是同一面旗，改旗色只改 src/version.js 一处。
HEX_RE = re.compile(r'^#[0-9a-fA-F]{6}$')


def ansi_code(kind: str):
    """行性质 -> ANSI 序列体。已知性质查表，`#rrggbb` 转 38;2;r;g;b。"""
    if not kind:
        return None
    if kind in ANSI:
        return ANSI[kind]
    if HEX_RE.match(kind):
        r, g, b = (int(kind[i:i + 2], 16) for i in (1, 3, 5))
        return f'38;2;{r};{g};{b}'
    return None


def paint(text: str, kind: str, color: bool) -> str:
    code = ansi_code(kind)
    if not color or not code:
        return text
    return f'\x1b[{code}m{text}\x1b[0m'


def emit_lines(lines, color: bool, out=None):
    out = out or sys.stdout
    for ln in lines or []:
        t = ln.get('t', '') if isinstance(ln, dict) else str(ln)
        c = ln.get('c', '') if isinstance(ln, dict) else ''
        print(paint(t, c, color), file=out, flush=True)


# ---------------------------------------------------------------- 会话存取

def load_session():
    try:
        with open(SESSION_FILE, 'r', encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return None


def save_session(data):
    os.makedirs(SESSION_DIR, exist_ok=True)
    tmp = SESSION_FILE + '.tmp'
    # 先写 tmp 再 replace：避免写一半断电留下损坏的会话文件
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    try:
        os.chmod(tmp, 0o600)
    except Exception:
        pass                      # Windows 上 chmod 基本无效，忽略
    os.replace(tmp, SESSION_FILE)


def clear_session():
    try:
        os.remove(SESSION_FILE)
        return True
    except FileNotFoundError:
        return False


# ---------------------------------------------------------------- HTTP

class Client:
    """带着登录 cookie 的极简 HTTP 客户端。"""

    def __init__(self, server: str, cookie: str | None = None):
        self.server = server.rstrip('/')
        self.cookie = cookie
        # 走系统代理太容易在本地地址上翻车（Clash 之类），本地直连。
        host = urllib.parse.urlparse(self.server).hostname or ''
        handlers = []
        if host in ('127.0.0.1', 'localhost', '::1'):
            handlers.append(urllib.request.ProxyHandler({}))
        self.opener = urllib.request.build_opener(*handlers)

    def _req(self, path: str, method: str = 'GET', body=None):
        url = self.server + path
        data = None
        headers = {'accept': 'application/json'}
        if body is not None:
            data = json.dumps(body, ensure_ascii=False).encode('utf-8')
            headers['content-type'] = 'application/json'
        if self.cookie:
            headers['cookie'] = self.cookie
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with self.opener.open(req, timeout=30) as resp:
                raw = resp.read() or b''
                status = resp.status
                sc = resp.headers.get('set-cookie')
        except urllib.error.HTTPError as e:
            raw = e.read() or b''
            status = e.code
            sc = e.headers.get('set-cookie') if e.headers else None
        except urllib.error.URLError as e:
            raise NetError(f'连不上 {self.server}：{e.reason}') from e
        payload = None
        if raw:
            try:
                payload = json.loads(raw.decode('utf-8'))
            except Exception:
                payload = {'raw': raw.decode('utf-8', 'replace')}
        return status, payload, sc

    # -- 具体接口 ------------------------------------------------------------
    def login(self, username: str, password: str):
        return self._req('/admin/api/auth/login', 'POST',
                         {'username': username, 'password': password})

    def me(self):
        return self._req('/admin/api/auth/me')

    def exec_line(self, line: str):
        return self._req('/admin/api/term/exec', 'POST', {'line': line})

    def events(self, after: int):
        return self._req(f'/admin/api/term/events?after={int(after)}')

    def cmds(self):
        return self._req('/admin/api/term/cmds')

    def runtime(self):
        return self._req('/admin/api/runtime')


class NetError(RuntimeError):
    pass


def asid_from_setcookie(sc: str | None) -> str | None:
    if not sc:
        return None
    first = sc.split(';')[0].strip()
    return first if first.startswith('asid=') else None


# ---------------------------------------------------------------- 行编辑

def make_reader(server_commands):
    """挑一个可用的行编辑器，返回 readline(prompt) -> str | None。

    优先级：readline（POSIX）> _pyrepl（Win 3.13+）> 整行读（兜底）。
    每一档都只是「怎么读一行」，业务逻辑不重复。
    """
    try:
        import readline  # noqa: F401

        def reader(prompt):
            try:
                return input(prompt)
            except EOFError:
                return None
        return reader
    except ImportError:
        pass

    # Windows：Python 3.13+ 自带 _pyrepl，import 之后 input() 就走它，
    # 于是 ↑ 历史和基本编辑都有了（本机 3.15 实测可用）。
    try:
        import _pyrepl.readline  # noqa: F401

        def reader(prompt):
            try:
                return input(prompt)
            except EOFError:
                return None
        return reader
    except Exception:
        pass

    # 最退化的一档：整行读，没有 ↑ 历史，但命令照样能敲。
    def reader(prompt):
        try:
            sys.stdout.write(prompt)
            sys.stdout.flush()
            line = sys.stdin.readline()
        except (EOFError, KeyboardInterrupt):
            return None
        if line == '':
            return None
        return line.rstrip('\r\n')

    return reader


# ---------------------------------------------------------------- 子命令

def cmd_login(args, color):
    server = resolve_server(args)
    c = Client(server)
    # 先问服务端要不要初始化，给一句人话而不是让用户对着 401 猜
    try:
        _, me, _ = c.me()
    except NetError as e:
        print(paint(str(e), 'err', color), file=sys.stderr)
        print('服务起来了吗？本地启动：pwsh -File serve.ps1  或  npx wrangler dev --port 8787', file=sys.stderr)
        return EXIT_NET
    if isinstance(me, dict) and me.get('needsSetup'):
        print(paint('库里的 admins 表还是空的：先在浏览器打开 /admin/login 创建第一个管理员。', 'warn', color), file=sys.stderr)

    username = args.username or os.environ.get('TRSH_USER')
    password = args.password or os.environ.get('TRSH_PASS')
    if not username:
        username = input('后台用户名: ').strip()
    if not password:
        password = getpass.getpass('密码（不回显）: ')
    if not username or not password:
        print(paint('用户名和密码都要给', 'err', color), file=sys.stderr)
        return EXIT_USAGE

    status, data, sc = c.login(username, password)
    if status != 200:
        msg = (data or {}).get('error') or f'HTTP {status}'
        print(paint('登录失败：' + msg, 'err', color), file=sys.stderr)
        return EXIT_DENIED
    cookie = asid_from_setcookie(sc)
    if not cookie:
        print(paint('登录成功但没拿到会话 cookie（服务端行为变了？）', 'err', color), file=sys.stderr)
        return EXIT_NET

    save_session({'server': server, 'cookie': cookie, 'username': username})
    who = ((data or {}).get('admin') or {}).get('username') or username
    print(paint(f'已登录：{who} @ {server}', 'ok', color))
    print(paint(f'会话存在 {SESSION_FILE}', 'dim', color))
    return EXIT_OK


def cmd_logout(args, color):
    if clear_session():
        print(paint('本地会话已删除。', 'ok', color))
    else:
        print(paint('本来就没有保存的会话。', 'dim', color))
    return EXIT_OK


def cmd_whoami(args, color):
    sess = require_session(color)
    if not sess:
        return EXIT_NET
    server = resolve_server(args, sess)
    c = Client(server, sess['cookie'])
    try:
        status, me, _ = c.me()
    except NetError as e:
        print(paint(str(e), 'err', color), file=sys.stderr)
        return EXIT_NET
    if status == 401 or not (me or {}).get('admin'):
        print(paint('会话已失效，重新 trsh login', 'err', color), file=sys.stderr)
        return EXIT_NET
    a = me['admin']
    print(paint(f"{a['username']} · 等级 {a['level']} {a['roleName']} @ {server}", 'ok', color))
    print(paint('能力 ' + ' '.join(a.get('caps') or []), 'dim', color))
    # 版本号顺手带上，省得为了看一眼版本再敲一条命令
    try:
        st, rt, _ = c.runtime()
        if st == 200 and rt:
            print(paint(f"{rt.get('name')} {rt.get('version')} · {rt.get('env')} · compat {rt.get('compat')}", 'dim', color))
    except NetError:
        pass
    return EXIT_OK


def cmd_version(args, color):
    """版本号 + 全部运行信息 + 跨旗。

    走的是后台终端的同一条命令（/admin/api/term/exec version），
    所以网页终端和这里打出来的东西逐字一致，不存在两边各写一份的问题。
    """
    sess = require_session(color)
    if not sess:
        return EXIT_NET
    c = Client(resolve_server(args, sess), sess['cookie'])
    try:
        status, data, _ = c.exec_line('version')
    except NetError as e:
        print(paint(str(e), 'err', color), file=sys.stderr)
        return EXIT_NET
    if status == 401:
        print(paint('会话已失效，重新 trsh login', 'err', color), file=sys.stderr)
        return EXIT_NET
    if status != 200 or data is None:
        print(paint(f'HTTP {status}', 'err', color), file=sys.stderr)
        return EXIT_DENIED
    emit_lines(data.get('lines'), color)
    return EXIT_OK if data.get('ok') else EXIT_DENIED


def cmd_exec(args, color):
    sess = require_session(color)
    if not sess:
        return EXIT_NET
    line = ' '.join(args.line).strip()
    if not line:
        print(paint('要给一条命令：trsh exec whoami', 'err', color), file=sys.stderr)
        return EXIT_USAGE
    c = Client(resolve_server(args, sess), sess['cookie'])
    try:
        status, data, _ = c.exec_line(line)
    except NetError as e:
        print(paint(str(e), 'err', color), file=sys.stderr)
        return EXIT_NET
    if status == 401:
        print(paint('会话已失效，重新 trsh login', 'err', color), file=sys.stderr)
        return EXIT_NET
    if status != 200 or data is None:
        print(paint(f'HTTP {status}：{(data or {}).get("error", "")}', 'err', color), file=sys.stderr)
        return EXIT_DENIED
    emit_lines(data.get('lines'), color)
    return EXIT_OK if data.get('ok') else EXIT_DENIED


def cmd_repl(args, color):
    sess = require_session(color)
    if not sess:
        return EXIT_NET
    server = resolve_server(args, sess)
    c = Client(server, sess['cookie'])

    try:
        status, me, _ = c.me()
    except NetError as e:
        print(paint(str(e), 'err', color), file=sys.stderr)
        return EXIT_NET
    if status == 401 or not (me or {}).get('admin'):
        print(paint('会话已失效，重新 trsh login', 'err', color), file=sys.stderr)
        return EXIT_NET
    a = me['admin']

    names = []
    try:
        _, cd, _ = c.cmds()
        names = [x.get('n') for x in (cd or {}).get('commands') or [] if x.get('n')]
    except NetError:
        pass

    reader = make_input(names)
    readline = reader
    # 横幅带版本号（拿不到就省略，不让它挡住进终端）
    ver = ''
    try:
        st, rt, _ = c.runtime()
        if st == 200 and rt and rt.get('version'):
            ver = ' v' + str(rt['version'])
    except NetError:
        pass
    banner = f"MTF群岛{ver} 后台终端 · {a['username']} ({a['level']} {a['roleName']}) @ {server}"
    print(paint(banner, 'head', color))
    print(paint('输入 help 看命令，version 看全部运行信息，exit 退出，Ctrl-C 中断当前输入。', 'dim', color))

    prompt = '❯ '
    while True:
        try:
            line = readline(prompt)
        except KeyboardInterrupt:
            print()
            continue
        if line is None:
            print()
            break
        line = line.strip()
        if not line:
            continue
        if line in ('exit', 'quit', ':q'):
            break
        if line == 'clear':
            os.system('cls' if os.name == 'nt' else 'clear')
            continue
        try:
            status, data, _ = c.exec_line(line)
        except NetError as e:
            print(paint(str(e), 'err', color), file=sys.stderr)
            continue
        if status == 401:
            print(paint('会话已失效，重新 trsh login', 'err', color), file=sys.stderr)
            return EXIT_NET
        if status != 200 or data is None:
            print(paint(f'HTTP {status}', 'err', color), file=sys.stderr)
            continue
        emit_lines(data.get('lines'), color)
    return EXIT_OK


def cmd_tail(args, color):
    """跟事件流：把别人（或自己在网页上）的操作实时打出来，像 tail -f。"""
    sess = require_session(color)
    if not sess:
        return EXIT_NET
    c = Client(resolve_server(args, sess), sess['cookie'])
    cursor = 0
    first = True
    try:
        while True:
            status, data, _ = c.events(cursor)
            if status == 401:
                print(paint('会话已失效，重新 trsh login', 'err', color), file=sys.stderr)
                return EXIT_NET
            if status != 200 or data is None:
                print(paint(f'HTTP {status}', 'err', color), file=sys.stderr)
                return EXIT_DENIED
            if first:
                print(paint('— 最近的操作 —', 'dim', color))
            for it in data.get('items') or []:
                ts = it.get('at') or 0
                import time as _t
                hhmm = _t.strftime('%H:%M', _t.localtime(ts))
                actor = str(it.get('actor') or '').replace('admin:', '').replace('access:', '')
                kind = 'warn' if it.get('admin') else ''
                target = (' ' + str(it.get('target'))[:60]) if it.get('target') else ''
                print(paint(f"{hhmm} {it.get('text')}{target}", kind, color)
                      + paint(f' · {actor}', 'dim', color), flush=True)
            cursor = data.get('cursor', cursor)
            first = False
            import time as _t
            _t.sleep(args.interval)
    except KeyboardInterrupt:
        print()
        return EXIT_OK
    except NetError as e:
        print(paint(str(e), 'err', color), file=sys.stderr)
        return EXIT_NET


def cmd_cmds(args, color):
    sess = require_session(color)
    if not sess:
        return EXIT_NET
    c = Client(resolve_server(args, sess), sess['cookie'])
    try:
        status, data, _ = c.cmds()
    except NetError as e:
        print(paint(str(e), 'err', color), file=sys.stderr)
        return EXIT_NET
    if status != 200 or data is None:
        print(paint(f'HTTP {status}', 'err', color), file=sys.stderr)
        return EXIT_DENIED
    for x in data.get('commands') or []:
        cap = x.get('cap') or '-'
        print(f"{x.get('n',''):<16} {x.get('u',''):<44} {cap}")
    return EXIT_OK


# ---------------------------------------------------------------- 辅助

def make_input(commands):
    """返回 readline(prompt) -> str | None，有 readline 时顺带装上 Tab 补全。"""
    reader = make_reader(commands)
    try:
        import readline as _r

        def complete(text, state):
            hits = [c + ' ' for c in commands if c.startswith(text)]
            return hits[state] if state < len(hits) else None
        _r.set_completer(complete)
        _r.parse_and_bind('tab: complete')
    except Exception:
        pass
    return reader


def resolve_server(args, sess=None):
    if getattr(args, 'server', None):
        return args.server.rstrip('/')
    if os.environ.get('TRSH_SERVER'):
        return os.environ['TRSH_SERVER'].rstrip('/')
    if sess and sess.get('server'):
        return sess['server']
    return DEFAULT_SERVER


def require_session(color):
    sess = load_session()
    if not sess:
        print(paint('还没登录。先跑：trsh login', 'err', color), file=sys.stderr)
        return None
    return sess


# ---------------------------------------------------------------- 入口

def build_parser():
    p = argparse.ArgumentParser(
        prog='trsh', description='transgender-inlands 后台终端的命令行客户端（Windows / Linux / macOS）')
    p.add_argument('--server', help='服务地址，默认 http://127.0.0.1:8787')
    p.add_argument('--no-color', action='store_true', help='不输出颜色')
    sub = p.add_subparsers(dest='cmd')

    s = sub.add_parser('login', help='登录并保存会话')
    s.add_argument('-u', '--username')
    s.add_argument('-p', '--password', help='不给就交互式输入；也可用 $TRSH_PASS')
    s.set_defaults(fn=cmd_login)

    sub.add_parser('logout', help='删除本地会话').set_defaults(fn=cmd_logout)
    sub.add_parser('whoami', help='看当前身份（带版本号）').set_defaults(fn=cmd_whoami)
    sub.add_parser('version', help='版本号 + 全部运行信息 + 跨旗').set_defaults(fn=cmd_version)
    sub.add_parser('cmds', help='列出服务端命令表').set_defaults(fn=cmd_cmds)

    s = sub.add_parser('exec', help='执行一条命令')
    s.add_argument('line', nargs=argparse.REMAINDER)
    s.set_defaults(fn=cmd_exec)

    sub.add_parser('repl', help='交互式终端（默认）').set_defaults(fn=cmd_repl)

    s = sub.add_parser('tail', help='实时跟随操作事件流')
    s.add_argument('--interval', type=float, default=3.0)
    s.set_defaults(fn=cmd_tail)
    return p


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    # 裸 `trsh`（或只给全局选项）直接进交互终端，手感跟 ssh / redis-cli 一致。
    # 判断依据：去掉全局选项后，第一个位置参数是不是已知子命令。
    KNOWN = {'login', 'logout', 'whoami', 'version', 'cmds', 'exec', 'repl', 'tail'}
    rest = [a for a in argv if not a.startswith('-')]
    # --server 的值不是子命令，要跳过；这里只要判断「有没有给出子命令」，
    # 所以先看有没有任何一个参数正好是已知子命令。
    has_cmd = any(a in KNOWN for a in argv)
    if not has_cmd and rest and rest[0] not in KNOWN and not rest[0].startswith('/'):
        # 出现了既不是子命令也不是路径的第一参数，交给 argparse 报错，不瞎猜
        pass
    if not has_cmd:
        argv = argv + ['repl']
    p = build_parser()
    args = p.parse_args(argv)
    if not getattr(args, 'fn', None):
        p.print_help()
        return EXIT_USAGE
    color = not args.no_color and _use_color(sys.stdout)
    try:
        return args.fn(args, color)
    except KeyboardInterrupt:
        print()
        return EXIT_OK
    except NetError as e:
        print(paint(str(e), 'err', color), file=sys.stderr)
        return EXIT_NET


if __name__ == '__main__':
    sys.exit(main())
