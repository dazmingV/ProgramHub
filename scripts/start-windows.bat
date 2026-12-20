@echo off
chcp 65001 >nul
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0.." || goto failed

where node >nul 2>nul
if errorlevel 1 (
  echo 未检测到 Node.js，请先安装 Node.js 24。
  goto failed
)
for /f %%V in ('node -p "process.versions.node.split('.')[0]"') do set "NODE_MAJOR=%%V"
if not "%NODE_MAJOR%"=="24" echo 当前 Node.js 主版本为 %NODE_MAJOR%，推荐使用 Node.js 24。

if not exist "node_modules" (
  echo 首次启动，正在安装本地依赖...
  call npm install
  if errorlevel 1 goto failed
)

if not exist "apps\local-hub\dist\server\index.js" goto build
if exist "apps\local-hub\dist\client\index.html" goto prepare
:build
echo 正在构建本地服务与前端页面...
call npm run build
if errorlevel 1 goto failed

:prepare
if not defined PROGRAM_HUB_PORT set "PROGRAM_HUB_PORT=4310"
powershell.exe -NoLogo -NoProfile -NonInteractive -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "if ($env:PROGRAM_HUB_PORT -notmatch '^[0-9]{1,5}$' -or [int]$env:PROGRAM_HUB_PORT -lt 1 -or [int]$env:PROGRAM_HUB_PORT -gt 65535) { throw 'PROGRAM_HUB_PORT 必须是 1 到 65535 的整数。' };" ^
  "$port = [int]$env:PROGRAM_HUB_PORT; $url = 'http://127.0.0.1:' + $port;" ^
  "$addresses = @('127.0.0.1','0.0.0.0','::');" ^
  "$owners = @(Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -eq $port -and $_.LocalAddress -in $addresses } | Select-Object -ExpandProperty OwningProcess -Unique);" ^
  "if (!$owners.Count) { exit 0 };" ^
  "foreach ($owner in $owners) {" ^
  "  $proc = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $owner);" ^
  "  if ($proc.Name -ne 'node.exe' -or $proc.CommandLine -notmatch '(?:^|[\s\x22\\/])apps[\\/]local-hub[\\/]dist[\\/]server[\\/]index\.js(?:[\s\x22]|$)') {" ^
  "    throw ('端口 ' + $port + ' 已被其他程序占用（PID ' + $owner + '），请更换 PROGRAM_HUB_PORT 后重试。')" ^
  "  }" ^
  "};" ^
  "Write-Host ('正在关闭旧版程序中心（PID ' + ($owners -join ', ') + '）...');" ^
  "$timer = [Diagnostics.Stopwatch]::StartNew();" ^
  "try {" ^
  "  $null = Invoke-WebRequest -UseBasicParsing -MaximumRedirection 0 -Uri ($url + '/api/shutdown') -Method Post -Headers @{Origin=$url} -ContentType 'application/json' -Body (ConvertTo-Json @{confirm=$true}) -TimeoutSec 3" ^
  "} catch {" ^
  "  if ($_.Exception.Response.StatusCode -eq 404) { Stop-Process -Id $owners -ErrorAction Stop }" ^
  "};" ^
  "do {" ^
  "  $busy = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | Where-Object { $_.Port -eq $port -and $_.Address.ToString() -in $addresses };" ^
  "  if (!$busy) { exit 0 }; Start-Sleep -Milliseconds 100" ^
  "} while ($timer.ElapsedMilliseconds -lt 3000);" ^
  "throw ('端口 ' + $port + ' 尚未释放，请等待旧服务完成操作后重试或更换 PROGRAM_HUB_PORT。')"
if errorlevel 1 goto failed

start "" /b powershell.exe -NoLogo -NoProfile -NonInteractive -Command ^
  "$url = 'http://127.0.0.1:' + [int]$env:PROGRAM_HUB_PORT;" ^
  "$timer = [Diagnostics.Stopwatch]::StartNew();" ^
  "while ($timer.ElapsedMilliseconds -lt 15000) {" ^
  "  $ready = $false;" ^
  "  try { $ready = (Invoke-WebRequest -UseBasicParsing -MaximumRedirection 0 -Uri ($url + '/api/health') -TimeoutSec 1 -ErrorAction Stop).StatusCode -eq 200 } catch {};" ^
  "  if ($ready) { Start-Process $url; exit 0 };" ^
  "  Start-Sleep -Milliseconds 300" ^
  "};" ^
  "Write-Host ('等待程序中心就绪超时，请检查启动信息。地址为 ' + $url)"

rem 保留完整入口路径，供下次启动时识别本程序的监听进程。
node apps\local-hub\dist\server\index.js
if errorlevel 1 goto failed
exit /b 0

:failed
pause
exit /b 1
