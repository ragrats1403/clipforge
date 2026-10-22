param(
  [ValidateSet('All', 'Admin', 'Session')]
  [string]$Suite = 'All',
  [switch]$SkipPreparation,
  [string]$Grep = ''
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

# Keep this focused acceptance run entirely inside disposable E2E resources.
$env:NODE_ENV = 'test'
$env:BILLING_ENABLED = 'false'
$env:DATABASE_URL = 'postgresql://clip_dev:clip_dev_password@localhost:5432/clip_e2e?schema=public'
$env:TEST_DATABASE_URL = $env:DATABASE_URL
$env:REDIS_URL = 'redis://localhost:6379/1'
$env:S3_ENDPOINT = 'http://127.0.0.1:9000'
$env:S3_REGION = 'us-east-1'
$env:S3_BUCKET = 'clip-e2e-artifacts'
$env:S3_ACCESS_KEY_ID = 'clip_dev_access'
$env:S3_SECRET_ACCESS_KEY = 'clip_dev_secret_key'
$env:S3_FORCE_PATH_STYLE = 'true'
$env:API_HOST = '127.0.0.1'
$env:API_PORT = '3101'
$env:WEB_ORIGIN = 'http://127.0.0.1:3100'
$env:APP_PUBLIC_URL = 'http://127.0.0.1:3100'
$env:NEXT_PUBLIC_API_URL = 'http://127.0.0.1:3101'
$env:E2E_BASE_URL = 'http://127.0.0.1:3100'
$env:AUTH_MODE = 'session'
$env:DEV_AUTH_ENABLED = 'false'
$env:NEXT_PUBLIC_AUTH_MODE = 'session'
$env:SESSION_COOKIE_SECURE = 'false'
$env:SESSION_TTL_SECONDS = '3600'
$env:ACTION_TOKEN_SIGNING_KEY = 'e2e-account-action-signing-key-32-bytes-minimum'
$env:EMAIL_PROVIDER = 'test-smtp'
$env:EMAIL_FROM = 'no-reply@clip.local'
$env:SMTP_HOST = '127.0.0.1'
$env:SMTP_PORT = '1025'
$env:SMTP_SECURE = 'false'
$env:MAILPIT_API_URL = 'http://127.0.0.1:8025'
$env:AUTH_RATE_LIMIT_WINDOW_SECONDS = '2'
$env:AUTH_RATE_LIMIT_MAX_ATTEMPTS = '20'
$env:TRANSCRIPTION_PROVIDER = 'deterministic-test'
$env:DETERMINISTIC_TRANSCRIPTION_FAIL_ONCE = 'false'
$env:SEMANTIC_PROVIDER = 'deterministic-test'
$env:REFRAME_PROVIDER = 'local-center-fallback'
$env:MIN_CLIP_DURATION_SECONDS = '1'
$env:TARGET_CLIP_DURATION_SECONDS = '2'
$env:MAX_CLIP_DURATION_SECONDS = '4'
$env:FINAL_MIN_CLIP_SECONDS = '1'
$env:FINAL_MAX_CLIP_SECONDS = '6'
$env:MIN_CANDIDATE_WORDS = '3'
$env:MAX_FINAL_CANDIDATES = '4'
$env:TOP_SEMANTIC_CANDIDATES = '4'
$env:FINAL_MAX_CLIPS = '1'
$env:SEMANTIC_SHORTLIST_SIZE = '4'
$env:RENDER_PRESET = 'ultrafast'
$env:FINAL_COMPOSITION_PRESET = 'fast'
$env:WORKER_CONCURRENCY = '2'
$env:WORKFLOW_RECONCILIATION_INTERVAL_MS = '500'
$env:OUTBOX_POLL_INTERVAL_MS = '250'
$env:RECONCILIATION_INTERVAL_MS = '1000'

# Let Playwright own color handling; inherited color variables create noisy warnings.
Remove-Item Env:FORCE_COLOR -ErrorAction SilentlyContinue
Remove-Item Env:NO_COLOR -ErrorAction SilentlyContinue

if (-not $env:npm_execpath) {
  $pnpmHome = Split-Path -Parent (Get-Command pnpm -ErrorAction Stop).Source
  $pnpmScript = Join-Path $pnpmHome 'node_modules/pnpm/bin/pnpm.mjs'
  if (-not (Test-Path -LiteralPath $pnpmScript)) {
    throw 'Unable to resolve the exact pnpm script required by the E2E lifecycle supervisor.'
  }
  $env:npm_execpath = $pnpmScript
}

$database = (& node scripts/assert-disposable-database.mjs | Select-Object -Last 1)
if ($LASTEXITCODE -ne 0 -or $database -ne 'clip_e2e') {
  throw 'Administrator acceptance requires the allowlisted clip_e2e database.'
}

if (-not $SkipPreparation) {
  Write-Host 'Preparing isolated administrator acceptance environment...'
  docker compose -f infrastructure/docker-compose.yml up -d --wait | Out-Host
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  docker compose -f infrastructure/docker-compose.yml exec -T postgres dropdb -U clip_dev --if-exists --force $database
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  docker compose -f infrastructure/docker-compose.yml exec -T postgres createdb -U clip_dev $database
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  docker compose -f infrastructure/docker-compose.yml exec -T redis redis-cli -n 1 FLUSHDB | Out-Null
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  pnpm db:migrate
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} else {
  Write-Host 'Reusing the already prepared disposable clip_e2e environment.'
}

$patterns = switch ($Suite) {
  'Admin' { @('admin-mfa.spec.ts$') }
  'Session' { @('tests.e2e.session-auth.spec.ts$') }
  default { @('admin-mfa.spec.ts$', 'mfa-security-management.spec.ts$', 'tests.e2e.session-auth.spec.ts$') }
}
$expectedCount = switch ($Suite) { 'Admin' { 4 } 'Session' { 4 } default { 11 } }
$patterns = @($patterns)

$grepArguments = if ($Grep) { @('--grep', $Grep) } else { @() }
$listArguments = @('exec', 'playwright', 'test') + $patterns + $grepArguments + @('--list')
$listing = (& pnpm @listArguments 2>&1) -join "`n"
$selectedCount = if ($listing -match 'Total: (\d+) tests?') { [int]$Matches[1] } else { 0 }
if ($LASTEXITCODE -ne 0 -or $selectedCount -lt 1 -or (-not $Grep -and $selectedCount -ne $expectedCount)) {
  Write-Error "Playwright selection guard failed. Expected $expectedCount tests without a grep filter and at least one with a filter.`n$listing"
  exit 1
}

Write-Host "Running exactly $selectedCount bounded $Suite browser tests with one stack lifecycle..."
$testArguments = @('exec', 'playwright', 'test') + $patterns + $grepArguments + @('--workers=1', '--global-timeout=900000', '--reporter=line')
& pnpm @testArguments
exit $LASTEXITCODE
