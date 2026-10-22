$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

$env:NODE_ENV = 'test'
# These browser journeys verify the media/auth pipeline, not paid billing.
# Keep credit billing disabled in the isolated E2E database; billing/credit
# behavior has dedicated integration tests and provider-backed acceptance.
$env:BILLING_ENABLED = 'false'
$env:DATABASE_URL = 'postgresql://clip_dev:clip_dev_password@localhost:5432/clip_e2e?schema=public'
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
$env:ACTION_TOKEN_SIGNING_KEY = 'e2e-account-action-signing-key-32-bytes-minimum'
$env:EMAIL_PROVIDER = 'test-smtp'
$env:EMAIL_FROM = 'no-reply@clip.local'
$env:SMTP_HOST = '127.0.0.1'
$env:SMTP_PORT = '1025'
$env:SMTP_SECURE = 'false'
$env:MAILPIT_API_URL = 'http://127.0.0.1:8025'
$env:NEXT_PUBLIC_API_URL = 'http://127.0.0.1:3101'
$env:DEV_AUTH_ENABLED = 'true'
$env:AUTH_MODE = 'dev'
$env:NEXT_PUBLIC_AUTH_MODE = 'dev'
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
$env:E2E_BASE_URL = 'http://127.0.0.1:3100'
$env:TEST_DATABASE_URL = $env:DATABASE_URL
$e2eDatabase = (& node scripts/assert-disposable-database.mjs | Select-Object -Last 1)
if ($LASTEXITCODE -ne 0 -or $e2eDatabase -ne 'clip_e2e') {
  throw 'E2E tests require the allowlisted clip_e2e database.'
}

Write-Host '$ docker compose -f infrastructure/docker-compose.yml up -d --wait'
docker compose -f infrastructure/docker-compose.yml up -d --wait
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host '$ recreate isolated clip_e2e database'
docker compose -f infrastructure/docker-compose.yml exec -T postgres dropdb -U clip_dev --if-exists --force $e2eDatabase
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
docker compose -f infrastructure/docker-compose.yml exec -T postgres createdb -U clip_dev $e2eDatabase
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host '$ pnpm db:migrate (clip_e2e)'
pnpm db:migrate
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host '$ pnpm exec tsx tests/e2e/setup-data.ts'
pnpm exec tsx tests/e2e/setup-data.ts
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$fixture = Join-Path $repo 'tests/e2e/.generated/creator-journey.mp4'
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $fixture) | Out-Null
Write-Host '$ ffmpeg generate rights-safe E2E fixture'
& ffmpeg -hide_banner -loglevel error -y -f lavfi -i 'testsrc2=size=640x360:rate=24:duration=6' -f lavfi -i 'sine=frequency=440:sample_rate=48000:duration=6' -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -shortest $fixture
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host '$ pnpm exec playwright test creator-journey.spec.ts'
pnpm exec playwright test creator-journey.spec.ts
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$env:DETERMINISTIC_TRANSCRIPTION_FAIL_ONCE = 'true'
Write-Host '$ pnpm exec playwright test retry-journey.spec.ts (one-time deterministic provider failure)'
pnpm exec playwright test retry-journey.spec.ts
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$env:URL_IMPORT_ENABLED = 'true'
$env:E2E_URL_IMPORT_WORKER = 'true'
Write-Host '$ pnpm exec playwright test url-import.spec.ts social-url-providers.spec.ts'
pnpm exec playwright test url-import.spec.ts social-url-providers.spec.ts
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$env:URL_IMPORT_ENABLED = 'false'
$env:E2E_URL_IMPORT_WORKER = 'false'
$env:AUTH_MODE = 'session'
$env:DEV_AUTH_ENABLED = 'false'
$env:NEXT_PUBLIC_AUTH_MODE = 'session'
$env:SESSION_COOKIE_SECURE = 'false'
$env:SESSION_TTL_SECONDS = '3600'
$env:AUTH_RATE_LIMIT_WINDOW_SECONDS = '2'
$env:AUTH_RATE_LIMIT_MAX_ATTEMPTS = '20'
$env:DETERMINISTIC_TRANSCRIPTION_FAIL_ONCE = 'false'
Write-Host '$ pnpm exec playwright test (anchored session/MFA/admin specs)'
pnpm exec playwright test 'admin-mfa.spec.ts$' 'mfa-security-management.spec.ts$' 'tests.e2e.session-auth.spec.ts$'
exit $LASTEXITCODE
