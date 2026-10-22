[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if ((node --version) -notmatch '^v24\.') { throw 'Node 24 is required.' }
if ((pnpm --version).Trim() -ne '11.19.0') { throw 'pnpm 11.19.0 is required.' }

pnpm billing:stripe:doctor
if ($LASTEXITCODE -ne 0) { throw 'Stripe doctor rejected the local configuration.' }

$hasSecret = [bool]$env:STRIPE_SECRET_KEY
if (-not $hasSecret -and (Test-Path '.env')) {
  $hasSecret = [bool](Select-String -LiteralPath '.env' -Pattern '^STRIPE_SECRET_KEY=sk_test_' -Quiet)
  if (Select-String -LiteralPath '.env' -Pattern '^STRIPE_SECRET_KEY=sk_live_' -Quiet) { throw 'LIVE STRIPE KEY REJECTED' }
}
if (-not $hasSecret) { throw "Add STRIPE_SECRET_KEY=sk_test_... to the gitignored file $root\.env, then rerun this script." }
if ($env:STRIPE_SECRET_KEY -and -not $env:STRIPE_SECRET_KEY.StartsWith('sk_test_')) { throw 'Only a Stripe test-mode key is accepted.' }

$catalogOutput = pnpm billing:stripe:bootstrap | Tee-Object -Variable displayedCatalog
if ($LASTEXITCODE -ne 0) { throw 'Stripe catalog bootstrap failed.' }
$catalogOutput | Write-Host

$envPath = Join-Path $root '.env'
$content = @(Get-Content -LiteralPath $envPath)
foreach ($name in @('STRIPE_STARTER_PRICE_ID', 'STRIPE_CREATOR_PRICE_ID', 'STRIPE_PRO_PRICE_ID')) {
  $match = $catalogOutput | Where-Object { $_ -match "^$name=price_" } | Select-Object -Last 1
  if (-not $match) { throw "Bootstrap did not return $name." }
  $replaced = $false
  $content = @($content | ForEach-Object {
    if ($_ -match "^$name=") { $replaced = $true; $match } else { $_ }
  })
  if (-not $replaced) { $content += $match }
}
Set-Content -LiteralPath $envPath -Value $content -Encoding utf8
Write-Host 'Saved the three non-secret test Price IDs to the gitignored root .env file.'
pnpm billing:stripe:validate
if ($LASTEXITCODE -ne 0) { throw 'Remote Stripe Price validation failed.' }
if (Get-Command stripe -ErrorAction SilentlyContinue) {
  stripe --version
  Write-Host 'Webhook listener: stripe listen --events checkout.session.completed,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,invoice.paid,invoice.payment_failed --forward-to http://localhost:3001/billing/webhooks/stripe'
} else {
  Write-Host 'Stripe CLI is missing. Install Stripe.StripeCli with winget, then run stripe login.'
}
