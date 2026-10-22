[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
pnpm billing:stripe:doctor
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if ($env:RUN_STRIPE_E2E -eq 'true') {
  pnpm billing:stripe:validate
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} else {
  Write-Host 'Provider-backed validation skipped. Set RUN_STRIPE_E2E=true only after test key, Price IDs, and webhook secret are configured.'
}
pnpm test:integration tests/unit/billing.test.ts tests/integration/billing-credits.test.ts tests/integration/billing-reconciliation.test.ts
