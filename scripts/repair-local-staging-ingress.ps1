param([switch]$RepairStaleForwards)
$ErrorActionPreference='Stop'
$labels=docker inspect clip-local-staging-3f1-proxy-1 --format '{{json .Config.Labels}}'
if($LASTEXITCODE -ne 0){throw 'Refusing missing staging proxy'}
$project=($labels|ConvertFrom-Json).'com.docker.compose.project'
if(-not $project -or $project.Trim() -ne 'clip-local-staging-3f1'){throw 'Refusing foreign or missing staging proxy'}
$internal=docker exec clip-local-staging-3f1-proxy-1 wget --no-check-certificate -qO- https://localhost/api/health/ready
if($LASTEXITCODE -ne 0 -or ($internal|Out-String) -notmatch '"status":"ready"'){throw 'Internal application is not ready; this is not a stale-forward-only failure'}
$external=curl.exe -k --max-time 5 -s -o NUL -w '%{http_code}' https://localhost:8443/api/health/ready
if($LASTEXITCODE -eq 0 -and $external -eq '200'){Write-Output 'HTTPS ingress healthy; no repair performed';exit 0}
if(-not $RepairStaleForwards){throw 'Internal readiness passes but host forwarding fails. Explicit -RepairStaleForwards required.'}
$envFile=Join-Path $PSScriptRoot '../.deploy-test-3f1/billing.env'
if(-not(Test-Path -LiteralPath $envFile)){throw 'Expected isolated billing configuration is missing'}
docker compose --env-file $envFile -f "$PSScriptRoot/../infrastructure/compose.production.yml" -f "$PSScriptRoot/../infrastructure/compose.local-staging.yml" -p clip-local-staging-3f1 up -d --no-deps --force-recreate proxy local-smtp
if($LASTEXITCODE -ne 0){throw 'Targeted staging forwarding recovery failed'}
$external=curl.exe -k --max-time 5 -s -o NUL -w '%{http_code}' https://localhost:8443/api/health/ready
if($LASTEXITCODE -ne 0 -or $external -ne '200'){throw 'Forwarding did not recover; do not repeat blindly'}
Write-Output 'Recovered only isolated staging proxy/mail forwarding; persistent volumes retained'
