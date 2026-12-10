# transgender-inlands 后台终端 —— PowerShell 启动器（Windows PowerShell 5.1 / PowerShell 7+）
#
# 用法（两种都行）：
#   .\tools\trsh.ps1 login
#   .\tools\trsh.ps1 exec overview
#
# 想在任何目录直接敲 trsh，把这行加进 $PROFILE：
#   function trsh { & 'C:\dsh\transgender-inlands\tools\trsh.ps1' @args }
#   （路径换成这个文件的绝对路径；$PROFILE 在 PS7 和 5.1 里是两份，都要加）
#
# 与 trsh.sh 的区别：这个帮你找 py/python，并把 UTF-8 输出设好，
# 免得中文在旧控制台里变成问号。
#
# ⚠ 文件编码必须是 UTF-8 **带 BOM**，别改成无 BOM。
#   系统自带的 Windows PowerShell 5.1 在无 BOM 时按 ANSI(cp936) 读脚本，
#   中文注释变成乱码后引号配错，整份脚本报 Unexpected token ')' 直接不跑。
#   PowerShell 7 默认 UTF-8，所以只用 pwsh 测是发现不了的（本机实测踩过）。
param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]] $Rest
)

$ErrorActionPreference = 'Stop'
$selfDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$py = Join-Path $selfDir 'trsh.py'

if (-not (Test-Path $py)) {
  Write-Error "找不到 $py"
  exit 1
}

# 控制台输出编码设成 UTF-8，中文才不会乱码（PowerShell 5.1 默认不是）
try {
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  $OutputEncoding = [System.Text.Encoding]::UTF8
} catch { }

function Resolve-Python {
  if ($env:TRSH_PYTHON) { return @($env:TRSH_PYTHON) }
  if (Get-Command py -ErrorAction SilentlyContinue) { return @('py', '-3') }
  if (Get-Command python -ErrorAction SilentlyContinue) { return @('python') }
  if (Get-Command python3 -ErrorAction SilentlyContinue) { return @('python3') }
  return $null
}

$exe = Resolve-Python
if (-not $exe) {
  Write-Error '没找到 Python。装一个：winget install Python.Python.3.13'
  exit 1
}

$exeArgs = @()
if ($exe.Length -gt 1) { $exeArgs = $exe[1..($exe.Length - 1)] }
$exeArgs += $py
if ($Rest) { $exeArgs += $Rest }

& $exe[0] @exeArgs
exit $LASTEXITCODE
