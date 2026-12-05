[CmdletBinding()]
param()
$ErrorActionPreference = 'Continue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$runtime = Join-Path $root '.clipforge-runtime'

function Get-ServicePattern([string]$Name) {
  switch ($Name) {
    'web' { return '(next[^\r\n]*(dev|start-server\.js|dist[/\\]bin[/\\]next)|[/\\]next[/\\]dist[/\\]server[/\\]lib[/\\]start-server\.js)' }
    'worker' { return 'workers[/\\]jobs[/\\]src[/\\]main\.ts' }
    default { return 'apps[/\\]api[/\\]src[/\\]main\.ts' }
  }
}

function Get-DescendantProcesses([int]$ParentId) {
  $all = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)
  $found = [System.Collections.Generic.List[object]]::new()
  $pending = [System.Collections.Generic.Queue[int]]::new()
  $pending.Enqueue($ParentId)
  while ($pending.Count -gt 0) {
    $id = $pending.Dequeue()
    foreach ($child in @($all | Where-Object { $_.ParentProcessId -eq $id })) {
      $found.Add($child)
      $pending.Enqueue([int]$child.ProcessId)
    }
  }
  return @($found)
}

function Stop-VerifiedService([string]$Name, [int]$Id) {
  $process = Get-CimInstance Win32_Process -Filter "ProcessId=$Id" -ErrorAction SilentlyContinue
  if (-not $process -or $process.Name -notmatch '^node(\.exe)?$' -or
      $process.CommandLine -notmatch (Get-ServicePattern $Name) -or
      $process.CommandLine -notlike "*$root*") { return $false }

  $tree = @(Get-DescendantProcesses $Id)
  foreach ($child in @($tree | Sort-Object { $_.ParentProcessId } -Descending)) {
    if ($child.Name -match '^(node|cmd|powershell)(\.exe)?$' -and $child.CommandLine -like "*$root*") {
      Stop-Process -Id ([int]$child.ProcessId) -Force -ErrorAction SilentlyContinue
    }
  }
  Stop-Process -Id $Id -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 500
  return -not (Get-Process -Id $Id -ErrorAction SilentlyContinue)
}

$stopped = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
foreach ($name in @('worker','api','web')) {
  $pidPath = Join-Path $runtime "$name.pid"
  $ids = [System.Collections.Generic.List[int]]::new()
  if (Test-Path -LiteralPath $pidPath) {
    $saved = 0
    if ([int]::TryParse((Get-Content -Raw -LiteralPath $pidPath), [ref]$saved) -and $saved -gt 0) { $ids.Add($saved) }
  }
  $port = switch ($name) { 'web' { 3000 } 'api' { 3001 } default { 3002 } }
  foreach ($owner in @(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)) {
    if (-not $ids.Contains([int]$owner)) { $ids.Add([int]$owner) }
  }
  $didStop = $false
  foreach ($id in $ids) {
    if (Stop-VerifiedService $name $id) {
      [void]$stopped.Add($name)
      $didStop = $true
      Write-Host "Stopped ClipForge $name process tree (PID $id)."
    }
  }
  if (Test-Path -LiteralPath $pidPath) {
    if ($didStop -or -not (Get-Process -Id $saved -ErrorAction SilentlyContinue)) { Remove-Item -LiteralPath $pidPath -Force -ErrorAction SilentlyContinue }
    elseif ($ids.Count -eq 0) { Remove-Item -LiteralPath $pidPath -Force -ErrorAction SilentlyContinue }
    else { Write-Warning "Preserved $name PID file because process ownership could not be verified." }
  }
  if (-not $didStop) { Write-Host "ClipForge ${name}: no verified running process found." }
}

# Stop only the explicitly named ClipForge local Compose projects. `stop` retains
# containers and named volumes; never use `down -v` or global Docker cleanup.
if (Get-Command docker -ErrorAction SilentlyContinue) {
  if (Test-Path (Join-Path $root 'infrastructure\docker-compose.yml')) {
    & docker compose -f (Join-Path $root 'infrastructure\docker-compose.yml') stop
    if ($LASTEXITCODE -eq 0) { Write-Host 'Stopped ClipForge infrastructure containers; persistent volumes retained.' }
    else { Write-Warning 'Could not stop the default ClipForge infrastructure Compose project.' }
  }
  $envFile = Join-Path $root '.deploy-test-3f1\staging.env'
  $composeFiles = @('infrastructure\compose.production.yml','infrastructure\compose.local-staging.yml','infrastructure\compose.staging-real-ai.yml') | ForEach-Object { Join-Path $root $_ }
  if ((Test-Path -LiteralPath $envFile) -and @($composeFiles | Where-Object { -not (Test-Path -LiteralPath $_) }).Count -eq 0) {
    & docker compose --env-file $envFile -f $composeFiles[0] -f $composeFiles[1] -f $composeFiles[2] -p clip-local-staging-3f1 stop
    if ($LASTEXITCODE -eq 0) { Write-Host 'Stopped ClipForge local-staging containers; persistent volumes retained.' }
    else { Write-Warning 'Could not stop the named ClipForge local-staging Compose project.' }
  }
}

Write-Host 'Stop complete. No containers or volumes were deleted; unrelated processes and Docker projects were left untouched.'
