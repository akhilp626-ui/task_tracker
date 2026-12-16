# Put the Task Tracker web app online through a Cloudflare Tunnel, at your own domain.
# The server keeps running on this PC (data stays in .\data); Cloudflare gives it a public https address.
#
#   powershell -ExecutionPolicy Bypass -File tools\cloudflare-tunnel.ps1 -Hostname tasks.example.com
#
# First run: a browser opens to sign in to Cloudflare and pick the domain (once per PC).
# Later runs reuse the same tunnel and address. Keep this window open; closing it takes the site offline.
param(
  [Parameter(Mandatory = $true)][string]$Hostname,
  [int]$Port = 8080,
  [string]$TunnelName = 'task-tracker'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

# 1. Find cloudflared (installed with winget, or cloudflared.exe copied into tools\)
$cf = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
foreach ($p in @("$PSScriptRoot\cloudflared.exe", "${env:ProgramFiles}\cloudflared\cloudflared.exe", "${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe")) {
  if (-not $cf -and (Test-Path $p)) { $cf = $p }
}
if (-not $cf) {
  Write-Host "cloudflared was not found. Install it (winget install Cloudflare.cloudflared) or copy cloudflared.exe into $PSScriptRoot" -ForegroundColor Red
  exit 1
}

# 2. Sign in to Cloudflare once (writes %USERPROFILE%\.cloudflared\cert.pem)
$cfDir = Join-Path $env:USERPROFILE '.cloudflared'
if (-not (Test-Path (Join-Path $cfDir 'cert.pem'))) {
  Write-Host 'Opening the browser: sign in to Cloudflare and choose the domain for the tracker...'
  & $cf tunnel login
  if ($LASTEXITCODE -ne 0) { exit 1 }
}

# 3. Create the tunnel the first time, then reuse it
$list = & $cf tunnel list --name $TunnelName --output json | ConvertFrom-Json
if (-not $list) {
  & $cf tunnel create $TunnelName
  if ($LASTEXITCODE -ne 0) { exit 1 }
  $list = & $cf tunnel list --name $TunnelName --output json | ConvertFrom-Json
}
$id = @($list)[0].id

# 4. Point the address at the tunnel (creates or updates the DNS record in Cloudflare)
& $cf tunnel route dns --overwrite-dns $TunnelName $Hostname
if ($LASTEXITCODE -ne 0) { exit 1 }

$config = Join-Path $cfDir "$TunnelName.yml"
@"
tunnel: $id
credentials-file: $(Join-Path $cfDir "$id.json")
ingress:
  - hostname: $Hostname
    service: http://localhost:$Port
  - service: http_status:404
"@ | Set-Content -Path $config -Encoding ascii

# 5. Start the tracker server if it is not already running
$up = $false
try { $up = (Invoke-RestMethod "http://127.0.0.1:$Port/healthz" -TimeoutSec 2).ok } catch {}
if (-not $up) {
  $env:PORT = "$Port"
  $env:PUBLIC_URL = "https://$Hostname"
  Start-Process -FilePath node -ArgumentList 'server/server.js' -WorkingDirectory $root -WindowStyle Minimized
  Start-Sleep -Seconds 3
}

Write-Host "`nTask Tracker is online at https://$Hostname  (keep this window open)`n" -ForegroundColor Green
& $cf tunnel --config $config run $TunnelName
