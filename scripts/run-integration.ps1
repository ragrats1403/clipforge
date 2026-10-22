# Compatibility wrapper for existing Windows operator instructions.
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
& pnpm test:integration @args
exit $LASTEXITCODE
