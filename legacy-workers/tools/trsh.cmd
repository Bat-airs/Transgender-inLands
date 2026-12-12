@echo off
chcp 936 >nul
rem transgender-inlands 后台终端 —— cmd.exe 启动器
rem
rem 只是一层胶水：把参数原样交给 trsh.py。逻辑一行都不写在这里 ——
rem cmd 的解析规则又怪又难调，业务逻辑全在 Python 里。
rem
rem 编码说明：本文件存成 GBK(cp936) + CRLF，首行 chcp 936。
rem cmd.exe 按当前代码页逐字节回显文件内容，存 UTF-8 就会变成乱码，
rem 带 BOM 更会直接让首行命令失效。改这个文件时别用 UTF-8 保存。
rem
rem 用法：tools\trsh.cmd login
rem       tools\trsh.cmd exec overview

setlocal
set "PY=%~dp0trsh.py"
if not exist "%PY%" (
  echo 找不到 trsh.py
  exit /b 1
)

if defined TRSH_PYTHON (
  "%TRSH_PYTHON%" "%PY%" %*
  exit /b %ERRORLEVEL%
)

where py >nul 2>nul
if %ERRORLEVEL%==0 (
  py -3 "%PY%" %*
  exit /b %ERRORLEVEL%
)

where python >nul 2>nul
if %ERRORLEVEL%==0 (
  python "%PY%" %*
  exit /b %ERRORLEVEL%
)

echo 没找到 Python。装一个：winget install Python.Python.3.13
exit /b 1
