#!/bin/sh
# transgender-inlands 后台终端 —— POSIX 启动器（Linux / macOS / WSL / Git Bash / MSYS2）
#
# 为什么要有这个：trsh.py 本身跨平台，但每个终端里「python 叫什么叫什么」不一样。
# 这里按顺序找一个能用的解释器，找到了就把参数原样交过去。
#
# 安装（任一）：
#   ln -s "$PWD/tools/trsh.sh" ~/.local/bin/trsh    # 或 /usr/local/bin
#   alias trsh="$PWD/tools/trsh.sh"                # 临时
#
# 之后用法和 Python 版完全一样：
#   trsh login
#   trsh exec overview
#   trsh tail
set -eu

# 本脚本所在的 tools 目录，跟当前工作目录无关（允许在任意地方调用）
SELF_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PY_SCRIPT="$SELF_DIR/trsh.py"

if [ ! -f "$PY_SCRIPT" ]; then
  echo "找不到 $PY_SCRIPT" >&2
  exit 1
fi

# 中文输出：Windows 的 Git Bash / MSYS2 里 Python 默认按 cp936 或 ASCII 写 stdout，
# 中文会变成乱码（本机实测）。强制 UTF-8，让输出和 Linux 上一致。
# 只在这两个变量没被用户显式设置时才设，不覆盖用户的配置。
: "${PYTHONIOENCODING:=utf-8}"
: "${PYTHONUTF8:=1}"
export PYTHONIOENCODING PYTHONUTF8

# 依次尝试：环境变量指定 > python3 > python > py（Windows 的 py 启动器，Git Bash 里也有）
if [ -n "${TRSH_PYTHON:-}" ]; then
  exec "$TRSH_PYTHON" "$PY_SCRIPT" "$@"
elif command -v python3 >/dev/null 2>&1; then
  exec python3 "$PY_SCRIPT" "$@"
elif command -v python  >/dev/null 2>&1; then
  exec python  "$PY_SCRIPT" "$@"
elif command -v py      >/dev/null 2>&1; then
  exec py -3   "$PY_SCRIPT" "$@"
else
  echo "没找到 Python。装一个：sudo apt install python3 / brew install python3" >&2
  exit 1
fi
