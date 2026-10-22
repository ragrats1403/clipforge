param([string]$WorkspaceId)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$backupRoot = Join-Path $root '.backups'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$target = Join-Path $backupRoot $stamp
New-Item -ItemType Directory -Force -Path (Join-Path $target 'objects') | Out-Null
$dump = Join-Path $target 'postgres.dump'
$compose = Join-Path $root 'infrastructure/docker-compose.yml'
$postgresContainer = (docker compose -f $compose ps -q postgres).Trim()
if (-not $postgresContainer) { throw 'PostgreSQL container is not running' }
$remoteDump = "/tmp/clip-backup-$PID.dump"
docker exec $postgresContainer pg_dump -U clip_dev -d clip_platform -Fc --no-owner --no-acl -f $remoteDump
if ($LASTEXITCODE -ne 0) { throw 'pg_dump failed' }
docker cp "${postgresContainer}:${remoteDump}" $dump
docker exec $postgresContainer rm -f $remoteDump
if ($LASTEXITCODE -ne 0) { throw 'copying PostgreSQL backup failed' }
$objectPath = (Join-Path $target 'objects').Replace('\','/')
$keysPath=Join-Path $target 'canonical-object-keys.txt'
$workspaceFilter=''
if ($WorkspaceId) { $parsed=[Guid]::Empty; if (-not [Guid]::TryParse($WorkspaceId,[ref]$parsed)) { throw 'WorkspaceId must be a UUID' }; $workspaceFilter=" WHERE `"workspaceId`"='$WorkspaceId'" }
$keySql="SELECT `"storageKey`" FROM `"VideoAsset`"$workspaceFilter UNION SELECT `"storageKey`" FROM `"Artifact`"$workspaceFilter ORDER BY 1;"
$keyLines=$keySql | docker compose -f $compose exec -T postgres psql -U clip_dev -d clip_platform -At
if ($LASTEXITCODE -ne 0) { throw 'canonical object query failed' }
[IO.File]::WriteAllText($keysPath,($keyLines -join "`n")+"`n",[Text.Encoding]::ASCII)
$copyScriptPath=Join-Path $target 'copy-canonical-objects.sh'
$copyScript=@'
set -eu
mc alias set source http://minio:9000 clip_dev_access clip_dev_secret_key >/dev/null
while IFS= read -r key; do
  [ -z "$key" ] && continue
  mkdir -p "/backup/$(dirname "$key")"
  mc cp --quiet "source/clip-artifacts/$key" "/backup/$key"
done </canonical-object-keys.txt
'@
[IO.File]::WriteAllText($copyScriptPath,$copyScript.Replace("`r`n","`n"),[Text.Encoding]::ASCII)
$keysMount=$keysPath.Replace('\','/')
$scriptMount=$copyScriptPath.Replace('\','/')
docker run --rm --network infrastructure_default -v "${objectPath}:/backup" -v "${keysMount}:/canonical-object-keys.txt:ro" -v "${scriptMount}:/copy-canonical-objects.sh:ro" --entrypoint sh quay.io/minio/minio@sha256:14cea493d9a34af32f524e538b8346cf79f3321eff8e708c1e2960462bd8936e /copy-canonical-objects.sh
if ($LASTEXITCODE -ne 0) { throw 'object backup failed' }
$objectCount=@(Get-Content -LiteralPath $keysPath | Where-Object { $_ }).Count
$manifest = @{ createdAt=(Get-Date).ToUniversalTime().ToString('o'); postgresFile='postgres.dump'; objectDirectory='objects'; workspaceScope=$WorkspaceId; canonicalObjectCount=$objectCount; encrypted=$false } | ConvertTo-Json
Set-Content -LiteralPath (Join-Path $target 'manifest.json') -Value $manifest -Encoding UTF8
Write-Output $target
