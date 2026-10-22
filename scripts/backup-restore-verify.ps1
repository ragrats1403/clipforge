param([Parameter(Mandatory=$true)][string]$BackupPath)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$resolved = (Resolve-Path -LiteralPath $BackupPath).Path
$allowed = (Resolve-Path -LiteralPath (Join-Path $root '.backups')).Path
if (-not $resolved.StartsWith($allowed + [IO.Path]::DirectorySeparatorChar)) { throw 'Backup path must be beneath .backups' }
$database = "clip_restore_verify_$PID"
$env:TEST_DATABASE_URL = "postgresql://clip_dev:clip_dev_password@localhost:5432/$database`?schema=public"
$validatedDatabase = (& node (Join-Path $root 'scripts/assert-disposable-database.mjs') | Select-Object -Last 1)
if ($LASTEXITCODE -ne 0 -or $validatedDatabase -ne $database) { throw 'Restore verification requires an allowlisted disposable database.' }
$compose = Join-Path $root 'infrastructure/docker-compose.yml'
docker compose -f (Join-Path $root 'infrastructure/docker-compose.yml') exec -T postgres psql -U clip_dev -d postgres -c "DROP DATABASE IF EXISTS $validatedDatabase"
docker compose -f (Join-Path $root 'infrastructure/docker-compose.yml') exec -T postgres psql -U clip_dev -d postgres -c "CREATE DATABASE $validatedDatabase"
$postgresContainer = (docker compose -f $compose ps -q postgres).Trim()
if (-not $postgresContainer) { throw 'PostgreSQL container is not running' }
$remoteDump = "/tmp/clip-restore-$PID.dump"
docker cp (Join-Path $resolved 'postgres.dump') "${postgresContainer}:${remoteDump}"
if ($LASTEXITCODE -ne 0) { throw 'copying PostgreSQL backup into restore container failed' }
docker exec $postgresContainer pg_restore -U clip_dev -d $validatedDatabase --no-owner --no-acl $remoteDump
if ($LASTEXITCODE -ne 0) { throw 'pg_restore failed' }
$countSql='SELECT json_build_object(''users'',(SELECT count(*) FROM "User"),''workspaces'',(SELECT count(*) FROM "Workspace"),''projects'',(SELECT count(*) FROM "Project"),''usageEvents'',(SELECT count(*) FROM "UsageEvent"),''artifacts'',(SELECT count(*) FROM "Artifact"),''billingAccounts'',(SELECT count(*) FROM "WorkspaceBillingAccount"),''entitlements'',(SELECT count(*) FROM "WorkspaceProductEntitlement"),''creditGrants'',(SELECT count(*) FROM "CreditGrant"),''webhookEvents'',(SELECT count(*) FROM "BillingWebhookEvent"));'
$counts = $countSql | docker compose -f (Join-Path $root 'infrastructure/docker-compose.yml') exec -T postgres psql -U clip_dev -d $validatedDatabase -At
if ($LASTEXITCODE -ne 0) { throw 'restore verification query failed' }
$artifactSql='SELECT "storageKey","sha256" FROM "Artifact";'
$csv = $artifactSql | docker compose -f (Join-Path $root 'infrastructure/docker-compose.yml') exec -T postgres psql -U clip_dev -d $validatedDatabase -At -F '|'
$objectPath=(Join-Path $resolved 'objects').Replace('\','/')
$verifyBucket="clip-restore-verify-$PID"
$restoreObjects=Join-Path $resolved 'restored-objects.verify'
New-Item -ItemType Directory -Force -Path $restoreObjects | Out-Null
$restoreMount=$restoreObjects.Replace('\','/')
try {
  docker run --rm --network infrastructure_default -v "${objectPath}:/backup:ro" --entrypoint sh quay.io/minio/minio@sha256:14cea493d9a34af32f524e538b8346cf79f3321eff8e708c1e2960462bd8936e -c "mc alias set target http://minio:9000 clip_dev_access clip_dev_secret_key >/dev/null && mc mb --ignore-existing target/$verifyBucket >/dev/null && mc mirror /backup target/$verifyBucket >/dev/null"
  if ($LASTEXITCODE -ne 0) { throw 'Object restore into isolated bucket failed' }
  docker run --rm --network infrastructure_default -v "${restoreMount}:/restored" --entrypoint sh quay.io/minio/minio@sha256:14cea493d9a34af32f524e538b8346cf79f3321eff8e708c1e2960462bd8936e -c "mc alias set target http://minio:9000 clip_dev_access clip_dev_secret_key >/dev/null && mc mirror target/$verifyBucket /restored >/dev/null"
  if ($LASTEXITCODE -ne 0) { throw 'Reading restored object bucket failed' }
  foreach ($line in $csv) { if (-not $line) { continue }; $parts=$line.Split('|',2); $file=Join-Path $restoreObjects $parts[0]; if (-not (Test-Path -LiteralPath $file)) { throw 'Missing restored object for canonical Artifact' }; $actual=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant(); if ($actual -ne $parts[1]) { throw 'Restored object SHA-256 mismatch' } }
} finally {
  docker run --rm --network infrastructure_default --entrypoint sh quay.io/minio/minio@sha256:14cea493d9a34af32f524e538b8346cf79f3321eff8e708c1e2960462bd8936e -c "mc alias set target http://minio:9000 clip_dev_access clip_dev_secret_key >/dev/null && mc rb --force target/$verifyBucket >/dev/null 2>&1 || true"
  docker exec $postgresContainer rm -f $remoteDump
  docker compose -f (Join-Path $root 'infrastructure/docker-compose.yml') exec -T postgres dropdb -U clip_dev --if-exists --force $validatedDatabase
  Remove-Item Env:TEST_DATABASE_URL -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $restoreObjects -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Output (@{ event='restore.verify.complete'; database=$validatedDatabase; counts=$counts; artifactHashesVerified=@($csv).Count } | ConvertTo-Json -Compress)
