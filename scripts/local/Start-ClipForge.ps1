[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$runtime = Join-Path $root '.clipforge-runtime'
$logDir = Join-Path $runtime 'logs'
New-Item -ItemType Directory -Force -Path $runtime, $logDir | Out-Null
$log = Join-Path $logDir 'launcher.log'
Start-Transcript -Path $log -Append | Out-Null
$started = [System.Collections.Generic.List[object]]::new()
function Fail([string]$Message) { throw $Message }
function Get-PortOwners([int]$Port) {
  @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique)
}
function Get-ServiceUrl([string]$Name, [hashtable]$EnvMap) {
  if ($Name -eq 'web') { return 'http://127.0.0.1:3000/' }
  if ($Name -eq 'api') { $port = if ($EnvMap['API_PORT']) { [int]$EnvMap['API_PORT'] } else { 3001 }; return "http://127.0.0.1:$port/health/ready" }
  $port = if ($EnvMap['WORKER_HEALTH_PORT']) { [int]$EnvMap['WORKER_HEALTH_PORT'] } else { 3002 }
  return "http://127.0.0.1:$port/health/ready"
}
function Test-ServiceReady([string]$Name, [hashtable]$EnvMap) {
  $owners = Get-PortOwners $(if ($Name -eq 'web') { 3000 } elseif ($Name -eq 'api') { if ($EnvMap['API_PORT']) { [int]$EnvMap['API_PORT'] } else { 3001 } } else { if ($EnvMap['WORKER_HEALTH_PORT']) { [int]$EnvMap['WORKER_HEALTH_PORT'] } else { 3002 } })
  if ($owners.Count -eq 0) { return $false }
  try {
    $response = Invoke-WebRequest -Uri (Get-ServiceUrl $Name $EnvMap) -TimeoutSec 3 -UseBasicParsing -ErrorAction Stop
    if ($response.StatusCode -ne 200) { return $false }
    if ($Name -eq 'web') { return $true }
    $payload = $response.Content | ConvertFrom-Json -ErrorAction Stop
    return $payload.status -eq 'ready'
  } catch { return $false }
}
function Wait-Http([string]$Url, [int]$Seconds = 90, [string]$ExpectedStatus = 'ready') {
  $until = (Get-Date).AddSeconds($Seconds)
  do {
    try {
      $r = Invoke-WebRequest -Uri $Url -TimeoutSec 3 -UseBasicParsing -ErrorAction Stop
      if ($r.StatusCode -eq 200) {
        if ($ExpectedStatus -eq 'ready') {
          try { $payload = $r.Content | ConvertFrom-Json -ErrorAction Stop } catch { $payload = $null }
          if ($payload.status -eq 'ready') { return }
        } else { return }
      }
    } catch { }
    Start-Sleep -Seconds 2
  } while ((Get-Date) -lt $until)
  Fail "Health check timed out: $Url"
}
function Get-ServicePattern([string]$Name) {
  if ($Name -eq 'web') { return 'next.*(start-server\.js|dist[/\\]bin[/\\]next)' }
  if ($Name -eq 'worker') { return 'workers[/\\]jobs[/\\]src[/\\]main\.ts' }
  return 'apps[/\\]api[/\\]src[/\\]main\.ts'
}
function Get-OwnedServiceProcess([string]$Name, [int]$Id) {
  $process = Get-CimInstance Win32_Process -Filter "ProcessId=$Id" -ErrorAction SilentlyContinue
  if (-not $process -or $process.Name -notmatch '^node(\.exe)?$') { return $null }
  if ($process.CommandLine -notmatch (Get-ServicePattern $Name) -or $process.CommandLine -notlike "*$root*") { return $null }
  return $process
}
function Start-Owned([string]$Name, [string]$File, [string]$Arguments, [string]$WorkingDirectory, [hashtable]$EnvMap) {
  $port = if ($Name -eq 'web') { 3000 } elseif ($Name -eq 'api') { if ($EnvMap['API_PORT']) { [int]$EnvMap['API_PORT'] } else { 3001 } } else { if ($EnvMap['WORKER_HEALTH_PORT']) { [int]$EnvMap['WORKER_HEALTH_PORT'] } else { 3002 } }
  $owners = Get-PortOwners $port
  if ($owners.Count -gt 0) {
    $matchingOwners = @($owners | Where-Object { Get-OwnedServiceProcess $Name ([int]$_) })
    if ($matchingOwners.Count -ne $owners.Count) {
      Fail "$Name port $port is occupied by PID(s) $($owners -join ', ') that could not be verified as this repository's service. No process was stopped."
    }
    if (Test-ServiceReady $Name $EnvMap) {
      Write-Host "$Name already healthy on port $port; reusing it without claiming ownership."
      return
    }
    $expectedStatus = if ($Name -eq 'web') { 'http' } else { 'ready' }
    Wait-Http (Get-ServiceUrl $Name $EnvMap) 120 $expectedStatus
    Write-Host "$Name was already starting on port $port and is now healthy; reusing it without claiming ownership."
    return
  }
  $pidPath = Join-Path $runtime "$Name.pid"
  if (Test-Path $pidPath) {
    $oldId = 0
    [void][int]::TryParse((Get-Content -Raw $pidPath), [ref]$oldId)
    if ($oldId -gt 0 -and (Get-Process -Id $oldId -ErrorAction SilentlyContinue)) {
      if (Get-OwnedServiceProcess $Name $oldId) { Fail "$Name PID $oldId belongs to this project but is not listening on port $port. Stop it with stop-clipforge.bat before retrying." }
      Fail "$Name PID file points to unrelated PID $oldId; preserved it and refused to start."
    }
    Remove-Item -LiteralPath $pidPath -Force
  }
  $out = Join-Path $logDir "$Name.out.log"; $err = Join-Path $logDir "$Name.err.log"
  $p = Start-Process -FilePath $File -ArgumentList $Arguments -WorkingDirectory $WorkingDirectory -RedirectStandardOutput $out -RedirectStandardError $err -PassThru -WindowStyle Hidden
  $started.Add([pscustomobject]@{Name=$Name;Pid=[int]$p.Id;PidPath=$pidPath})
  $serviceUrl = Get-ServiceUrl $Name $EnvMap
  $expectedStatus = if ($Name -eq 'web') { 'http' } else { 'ready' }
  Wait-Http $serviceUrl 120 $expectedStatus
  $owners = Get-PortOwners $port
  $trackedId = $null
  foreach ($ownerId in $owners) { if (Get-OwnedServiceProcess $Name ([int]$ownerId)) { $trackedId = [int]$ownerId; break } }
  if (-not $trackedId) { Fail "$Name became healthy, but its listening process identity could not be verified. It was not recorded as safe to stop." }
  if ($started.Count -gt 0 -and $started[$started.Count - 1].Name -eq $Name) { $started[$started.Count - 1].Pid = $trackedId }
  Set-Content -LiteralPath $pidPath -Value $trackedId
  Write-Host "Started $Name (PID $trackedId)."
}
try {
  Write-Host "ClipForge local startup - $root"
  if (-not (Test-Path (Join-Path $root 'package.json')) -or -not (Test-Path (Join-Path $root 'pnpm-workspace.yaml'))) { Fail 'Repository root is missing package.json or pnpm-workspace.yaml.' }
  foreach ($tool in @('node','pnpm','docker','ffmpeg','ffprobe')) { if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { Fail "Required command is not installed or not on PATH: $tool" } }
    $nodeVersion = (node --version).TrimStart('v')
  $nodeMajor = [int]($nodeVersion.Split('.')[0])
  if ($nodeMajor -ne 24) { Fail "Node.js 24 is required; detected major version $nodeMajor." }
  $envFile = Join-Path $root '.env'
  if (-not (Test-Path $envFile)) { Fail 'Missing .env. Copy .env.example to .env and review local settings first.' }
  Push-Location $root
  try {
    foreach ($line in Get-Content $envFile) { if ($line -match '^\s*([^#=\s]+)\s*=\s*(.*)\s*$') { [Environment]::SetEnvironmentVariable($matches[1], $matches[2].Trim('"').Trim("'"), 'Process') } }
    $env:PATH = (Join-Path $root 'node_modules\.bin') + ';' + (Join-Path $root 'apps\web\node_modules\.bin') + ';' + $env:PATH
    docker info *> $null
    if ($LASTEXITCODE -ne 0) { Fail 'Docker Desktop/Engine is not ready. Start it and retry.' }
    Write-Host 'Starting only the repository infrastructure services; persistent volumes are preserved.'
    pnpm infra:up
    if ($LASTEXITCODE -ne 0) { Fail 'Infrastructure startup failed. Inspect Docker output and launcher logs.' }
    pnpm db:generate
    if ($LASTEXITCODE -ne 0) { Fail 'Prisma client generation failed.' }
    pnpm db:migrate
    if ($LASTEXITCODE -ne 0) { Fail 'Prisma migrations failed; no database reset was attempted.' }
    $envMap = @{}
    foreach ($line in Get-Content $envFile) { if ($line -match '^\s*([^#=\s]+)\s*=\s*(.*)\s*$') { $envMap[$matches[1]] = $matches[2].Trim('"').Trim("'") } }
    $transcription = $envMap['TRANSCRIPTION_PROVIDER']; if (-not $transcription) { $transcription = 'deterministic-test' }
    $semantic = $envMap['SEMANTIC_PROVIDER']; if (-not $semantic) { $semantic = 'deterministic-test' }
    if ($envMap['NEXT_PUBLIC_AUTH_MODE'] -and $envMap['AUTH_MODE'] -and $envMap['NEXT_PUBLIC_AUTH_MODE'] -ne $envMap['AUTH_MODE']) { Fail 'AUTH_MODE and NEXT_PUBLIC_AUTH_MODE disagree in .env.' }
    $bucket = $envMap['S3_BUCKET']; if (-not $bucket) { $bucket = 'clip-artifacts' }
    $mc = Get-Command mc -ErrorAction SilentlyContinue
    if ($mc -and $envMap['S3_ACCESS_KEY_ID'] -and $envMap['S3_SECRET_ACCESS_KEY']) {
      & $mc.Source alias set clipforge-local http://127.0.0.1:9000 $envMap['S3_ACCESS_KEY_ID'] $envMap['S3_SECRET_ACCESS_KEY'] *> $null
      & $mc.Source mb --ignore-existing "clipforge-local/$bucket" *> $null
      if ($LASTEXITCODE -ne 0) { Fail "MinIO is reachable but bucket '$bucket' could not be verified/created; inspect MinIO and .env." }
    } else { Write-Warning 'MinIO client (mc) is unavailable; verify the configured bucket exists in MinIO before uploading.' }
    if ($transcription -eq 'whisper-http') { if (-not $envMap['TRANSCRIPTION_ENDPOINT']) { Fail 'whisper-http is configured without TRANSCRIPTION_ENDPOINT.' }; try { $null=Invoke-WebRequest -Uri $envMap['TRANSCRIPTION_ENDPOINT'] -Method Options -TimeoutSec 5 -UseBasicParsing } catch { if (-not $_.Exception.Response) { Fail 'Configured Whisper endpoint is unreachable.' } } }
    if ($semantic -eq 'openai-compatible' -and -not $envMap['SEMANTIC_API_KEY']) { Fail 'SEMANTIC_PROVIDER is openai-compatible but SEMANTIC_API_KEY is absent from .env.' }
    $node = (Get-Command node).Source
    Start-Owned 'api' $node 'node_modules/tsx/dist/cli.mjs watch --tsconfig apps/api/tsconfig.json apps/api/src/main.ts' $root $envMap
    Start-Owned 'worker' $node 'node_modules/tsx/dist/cli.mjs watch workers/jobs/src/main.ts' $root $envMap
    Start-Owned 'web' $node 'node_modules/next/dist/bin/next dev' (Join-Path $root 'apps/web') $envMap
    $apiPort = if ($envMap['API_PORT']) { [int]$envMap['API_PORT'] } else { 3001 }
    $workerPort = if ($envMap['WORKER_HEALTH_PORT']) { [int]$envMap['WORKER_HEALTH_PORT'] } else { 3002 }
    Wait-Http "http://127.0.0.1:$apiPort/health/ready" 15
    Wait-Http "http://127.0.0.1:$workerPort/health/ready" 15
    Wait-Http 'http://127.0.0.1:3000/' 15 'http'
    Start-Process 'http://localhost:3000'
    Write-Host "`nClipForge is ready: http://localhost:3000"
    Write-Host "API readiness: http://localhost:3001/health/ready"
    Write-Host "Configured transcription=$transcription; semantic ranking=$semantic."
    Write-Host "Launcher-owned process IDs are in $runtime. Logs are in $logDir."
  } finally { Pop-Location }
} catch {
  $started.Reverse()
  foreach ($entry in $started) {
    $process = Get-OwnedServiceProcess $entry.Name $entry.Pid
    if ($process) { Stop-Process -Id $entry.Pid -Force -ErrorAction SilentlyContinue }
  }
  Write-Error ("ClipForge startup failed: " + $_.Exception.Message)
  Write-Host "Review launcher logs: $logDir"
  exit 1
} finally { Stop-Transcript | Out-Null }


