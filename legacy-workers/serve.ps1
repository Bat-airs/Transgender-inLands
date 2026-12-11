# 启动本地服务（窗口里能直接看到日志和验证码）
# 已经是启动状态时，只负责把浏览器打开，不会重复起一个服务。
param([switch]$Test, [string]$Persist = '.wrangler-v031')

$ErrorActionPreference = 'Stop'
$url = 'http://127.0.0.1:8787'
Set-Location $PSScriptRoot

# --persist-to 换目录 = 换一个库：不传就是空的 .wrangler（4 KB 空壳，站点一片空）。
# 本地有数据的库是 .wrangler-v031，所以默认指它；要换库：serve.ps1 -Persist .wrangler-xxx
Write-Host "  数据库目录：$Persist" -ForegroundColor DarkGray

function Test-Up {
  try {
    $r = Invoke-WebRequest "$url/api/config" -TimeoutSec 2 -UseBasicParsing
    return ($r.StatusCode -eq 200)
  } catch { return $false }
}

if (Test-Up) {
  if ($Test) { Write-Host "已在运行：$url"; exit 0 }
  Write-Host "服务已经在运行，正在打开浏览器……"
  Start-Process $url
  Write-Host "要看验证码请开 $url/dev/codes"
  exit 0
}

if ($Test) { Write-Host "未运行：$url"; exit 1 }

Write-Host ""
Write-Host "  本地服务启动中，这个窗口就是它的终端。" -ForegroundColor Yellow
Write-Host "  验证码会打在这里，也可以直接开：$url/dev/codes" -ForegroundColor Yellow
Write-Host "  关掉这个窗口 = 关掉网站。" -ForegroundColor Yellow
Write-Host ""

# 等端口真正能响应再开浏览器，避免打开一个打不开的页面
Start-Process pwsh -WindowStyle Hidden -ArgumentList @(
  '-NoProfile', '-Command',
  "1..30 | ForEach-Object { try { if ((Invoke-WebRequest '$url/api/config' -TimeoutSec 1 -UseBasicParsing).StatusCode -eq 200) { Start-Process '$url'; break } } catch {}; Start-Sleep 1 }"
)

# 出网中继：workerd 不认系统代理，Worker 里 fetch 出去的 Google 请求要经它转发
function Test-Port([int]$Port) {
  $c = New-Object System.Net.Sockets.TcpClient
  try { $c.Connect('127.0.0.1', $Port); return $true } catch { return $false } finally { $c.Dispose() }
}

$relay = $null
if (-not (Test-Port 8790)) {
  Write-Host "  启动出网中继 8790（Google 登录用）……" -ForegroundColor DarkGray
  $relay = Start-Process -FilePath 'py' -ArgumentList '-3', "`"$PSScriptRoot\tools\dev-egress-relay.py`"" `
    -WindowStyle Hidden -PassThru
}

try {
  npx wrangler dev --port 8787 --ip 127.0.0.1 --persist-to $Persist
} finally {
  if ($relay -and -not $relay.HasExited) { Stop-Process -Id $relay.Id -Force -ErrorAction SilentlyContinue }
}
