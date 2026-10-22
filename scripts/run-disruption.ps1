$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo
$infra = @('-f','infrastructure/docker-compose.yml')
$disruption = @('-f','infrastructure/compose.disruption.yml')
$disruptionDatabase = "clip_disruption_$((Get-Date).ToUniversalTime().ToString('yyyyMMddHHmmss'))_$PID"
$env:DATABASE_URL = "postgresql://clip_dev:clip_dev_password@localhost:5432/$disruptionDatabase`?schema=public"
$env:TEST_DATABASE_URL = $env:DATABASE_URL
$validatedDatabase = (& node scripts/assert-disposable-database.mjs | Select-Object -Last 1)
if ($LASTEXITCODE -ne 0 -or $validatedDatabase -ne $disruptionDatabase) {
  throw 'Disruption tests require an allowlisted disposable database.'
}
$env:S3_ENDPOINT = 'http://127.0.0.1:9000'
$env:DISRUPTION_API = 'http://127.0.0.1:3201'

function Invoke-Driver([string[]]$Arguments) {
  $output = & docker compose @disruption exec -T -e DISRUPTION_API=http://127.0.0.1:3001 -e DISRUPTION_SOURCE_PATH=/tmp/disruption-source.mp4 api node /app/disruption-driver.mjs @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Disruption driver failed: $($Arguments -join ' ')" }
  return ($output | Select-Object -Last 1 | ConvertFrom-Json)
}
function Wait-Http([string]$Url,[int]$Expected=200,[int]$Seconds=60) {
  $until=(Get-Date).AddSeconds($Seconds)
  do { try { $response=Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 2; if ($response.StatusCode -eq $Expected) { return } } catch {} ; Start-Sleep -Milliseconds 500 } while((Get-Date)-lt $until)
  throw "Timed out waiting for $Url"
}
function Wait-MediaProcess {
  $until=(Get-Date).AddMinutes(3)
  do { try { $body=(Invoke-WebRequest -UseBasicParsing -Uri http://127.0.0.1:3202/metrics -Headers @{Authorization='Bearer disruption-metrics-token-at-least-32-characters'} -TimeoutSec 2).Content; if($body -match 'clip_worker_active_media_processes ([1-9][0-9]*)'){return} } catch {}; Start-Sleep -Milliseconds 100 } while((Get-Date)-lt $until)
  throw 'Timed out waiting for active FFmpeg'
}
function Wait-Email([string]$Id,[string]$Status,[int]$Seconds=60) {
  $until=(Get-Date).AddSeconds($Seconds)
  do { $row=Invoke-Driver @('email',$Id); if($row.status -eq $Status){return $row}; Start-Sleep -Milliseconds 500 } while((Get-Date)-lt $until)
  throw "Timed out waiting for email $Status"
}

$results=[ordered]@{}
try {
  & docker compose @infra up -d --wait
  if($LASTEXITCODE -ne 0){throw 'Infrastructure startup failed'}
  & docker compose @infra exec -T postgres createdb -U clip_dev $validatedDatabase
  if($LASTEXITCODE -ne 0){throw 'Disruption database creation failed'}
  pnpm --filter @clip/database exec prisma migrate deploy
  if($LASTEXITCODE -ne 0){throw 'Disruption database migration failed'}
  & docker compose @disruption up -d
  if($LASTEXITCODE -ne 0){throw 'Disruption application startup failed'}
  $fixture=Join-Path ([IO.Path]::GetTempPath()) 'clip-disruption-source.mp4'
  & ffmpeg -nostdin -y -v error -f lavfi -i testsrc2=size=640x360:rate=30 -f lavfi -i sine=frequency=440:sample_rate=48000 -t 12 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac $fixture
  if($LASTEXITCODE -ne 0){throw 'Disruption fixture generation failed'}
  & docker compose @disruption cp tests/disruption/driver.mjs api:/app/disruption-driver.mjs
  & docker compose @disruption cp scripts/assert-disposable-database.mjs api:/app/assert-disposable-database.mjs
  & docker compose @disruption cp $fixture api:/tmp/disruption-source.mp4
  Wait-Http http://127.0.0.1:3201/health/ready
  Wait-Http http://127.0.0.1:3202/health/ready

  $sig=Invoke-Driver @('setup-workflow')
  $null=Invoke-Driver @('wait-stage',$sig.runId,'ENHANCED_VIDEO_COMPOSITION','RUNNING')
  Wait-MediaProcess
  $before=& docker compose @disruption exec -T worker sh -lc 'for f in /proc/[0-9]*/comm; do read c < "$f" 2>/dev/null || continue; [ "$c" = ffmpeg ] && { echo "$f"; exit 0; }; done; exit 1'
  if($LASTEXITCODE -ne 0){throw 'FFmpeg was not visible before SIGTERM'}
  & docker compose @disruption stop -t 2 worker
  if($LASTEXITCODE -ne 0){throw 'Worker SIGTERM failed'}
  & docker compose @disruption up -d worker
  Wait-Http http://127.0.0.1:3202/health/ready
  $sigRun=Invoke-Driver @('wait-run',$sig.runId)
  $sigCanonical=Invoke-Driver @('canonical',$sig.runId)
  if($sigRun.status -ne 'COMPLETED' -or $sigCanonical.canonicalVideos -ne 1 -or $sigCanonical.artifacts -ne 1){throw 'SIGTERM recovery did not produce one canonical result'}
  $results.SIGTERM_WORKER_FFMPEG='PASS'

  $minio=Invoke-Driver @('setup-workflow')
  $null=Invoke-Driver @('wait-stage',$minio.runId,'ENHANCED_VIDEO_COMPOSITION','RUNNING')
  Wait-MediaProcess
  & docker compose @infra stop minio
  Start-Sleep -Seconds 3
  try { Invoke-WebRequest -UseBasicParsing -Uri http://127.0.0.1:3201/health/ready -TimeoutSec 2 | Out-Null; throw 'API readiness stayed healthy during MinIO outage' } catch { if($_.Exception.Message -eq 'API readiness stayed healthy during MinIO outage'){throw} }
  $during=Invoke-Driver @('canonical',$minio.runId)
  if($during.status -eq 'COMPLETED' -or $during.canonicalVideos -ne 0){throw 'False canonical READY state during MinIO outage'}
  & docker compose @infra start minio
  Wait-Http http://127.0.0.1:9000/minio/health/live
  $minioRun=Invoke-Driver @('wait-run',$minio.runId)
  if($minioRun.status -eq 'FAILED' -or $minioRun.status -eq 'NEEDS_ATTENTION'){ $null=Invoke-Driver @('retry-run',$minio.runId); $minioRun=Invoke-Driver @('wait-run',$minio.runId) }
  $minioCanonical=Invoke-Driver @('canonical',$minio.runId)
  if($minioRun.status -ne 'COMPLETED' -or $minioCanonical.canonicalVideos -ne 1 -or $minioCanonical.artifacts -ne 1){throw 'MinIO recovery did not produce one canonical result'}
  $results.MINIO_OUTAGE_RECOVERY='PASS'

  $apiRun=Invoke-Driver @('setup-workflow')
  # Deterministic transcription can finish between polling intervals. Use the
  # deliberately slow real FFmpeg stage to prove the API restarts while the
  # workflow is unquestionably active without coupling API availability to it.
  $null=Invoke-Driver @('wait-stage',$apiRun.runId,'ENHANCED_VIDEO_COMPOSITION','RUNNING')
  Wait-MediaProcess
  & docker compose @disruption restart api
  Wait-Http http://127.0.0.1:3201/health/live
  Wait-Http http://127.0.0.1:3201/health/ready
  $apiFinal=Invoke-Driver @('wait-run',$apiRun.runId)
  $apiCanonical=Invoke-Driver @('canonical',$apiRun.runId)
  if($apiFinal.status -ne 'COMPLETED' -or $apiCanonical.clipCount -ne 1 -or $apiCanonical.canonicalVideos -ne 1){throw 'API restart workflow did not reconstruct canonically'}
  $results.API_RESTART_WORKFLOW='PASS'

  & docker compose @infra stop mailpit
  $email=Invoke-Driver @('setup-email')
  $failed=Wait-Email $email.deliveryId 'FAILED'
  $metrics=(Invoke-WebRequest -UseBasicParsing -Uri http://127.0.0.1:3202/metrics -Headers @{Authorization='Bearer disruption-metrics-token-at-least-32-characters'}).Content
  if($metrics -notmatch 'clip_email_delivery_events_total\{purpose="EMAIL_VERIFICATION",result="failure"\} [1-9]' -or $metrics -notmatch 'result="retry"'){throw 'SMTP failure/retry metrics missing'}
  & docker compose @infra start mailpit
  Wait-Http http://127.0.0.1:8025/api/v1/messages
  $sent=Wait-Email $email.deliveryId 'SENT' 90
  $metrics=(Invoke-WebRequest -UseBasicParsing -Uri http://127.0.0.1:3202/metrics -Headers @{Authorization='Bearer disruption-metrics-token-at-least-32-characters'}).Content
  if($metrics -notmatch 'result="success"'){throw 'SMTP success metric missing'}
  $messages=(Invoke-WebRequest -UseBasicParsing -Uri http://127.0.0.1:8025/api/v1/messages).Content | ConvertFrom-Json
  if(-not ($messages.messages.To | Where-Object {$_ -match [regex]::Escape($email.email)})){throw 'Recovered email not found in Mailpit'}
  $results.SMTP_OUTAGE_RECOVERY='PASS'
  $results.Values | ForEach-Object { if($_ -ne 'PASS'){throw 'Disruption failure'} }
  $results.GetEnumerator() | ForEach-Object { Write-Host "$($_.Key) $($_.Value)" }
} finally {
  & docker compose @disruption down --remove-orphans
  & docker compose @infra exec -T postgres dropdb -U clip_dev --if-exists --force $validatedDatabase
  Remove-Item Env:TEST_DATABASE_URL -ErrorAction SilentlyContinue
}
