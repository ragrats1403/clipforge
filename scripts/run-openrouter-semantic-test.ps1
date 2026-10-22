[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$pnpmCommand = Get-Command pnpm -ErrorAction SilentlyContinue
if ($null -eq $pnpmCommand) {
  $bundledPnpm = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\bin\fallback\pnpm.cmd'
  if (Test-Path -LiteralPath $bundledPnpm) {
    $pnpmExecutable = $bundledPnpm
  }
  else {
    throw 'pnpm was not found. Install Node.js with Corepack/pnpm, restart the terminal, or run this script from Codex.'
  }
}
else {
  $pnpmExecutable = $pnpmCommand.Source
}
$savedPath = $env:Path
$pnpmDirectory = Split-Path -Parent $pnpmExecutable
$bundledNodeDirectory = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin'
$pathEntries = @($pnpmDirectory)
if (Test-Path -LiteralPath $bundledNodeDirectory) {
  $pathEntries += $bundledNodeDirectory
}
$env:Path = (($pathEntries + @($savedPath)) -join [IO.Path]::PathSeparator)
$hadExistingKey = -not [string]::IsNullOrWhiteSpace($env:SEMANTIC_API_KEY)
$temporaryKey = $false
$saved = @{}
$configuredNames = @(
  'RUN_REAL_SEMANTIC_TESTS',
  'SEMANTIC_PROVIDER',
  'SEMANTIC_MODEL',
  'SEMANTIC_ENDPOINT',
  'SEMANTIC_STRUCTURED_OUTPUT_MODE'
)

foreach ($name in $configuredNames) {
  $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}

try {
  if (-not $hadExistingKey) {
    $secureKey = Read-Host 'Paste OpenRouter API key' -AsSecureString
    if ($secureKey.Length -eq 0) {
      throw 'An OpenRouter API key is required.'
    }
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
    try {
      $plainKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer).Trim()
      if ($plainKey -notmatch '^sk-or-' -or $plainKey -match '\s') {
        throw 'The supplied value does not look like an OpenRouter API key. Copy the complete key without surrounding whitespace.'
      }
      $env:SEMANTIC_API_KEY = $plainKey
      $temporaryKey = $true
    }
    finally {
      $plainKey = $null
      [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
      $secureKey.Dispose()
    }
  }

  $env:RUN_REAL_SEMANTIC_TESTS = 'true'
  $env:SEMANTIC_PROVIDER = 'openai-compatible'
  $env:SEMANTIC_MODEL = 'google/gemma-4-31b-it:free'
  $env:SEMANTIC_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions'
  $env:SEMANTIC_STRUCTURED_OUTPUT_MODE = 'json-object'

  if (-not $env:SEMANTIC_MODEL.EndsWith(':free', [StringComparison]::Ordinal)) {
    throw 'Refusing to run: semantic model is not an explicit :free variant.'
  }

  Push-Location $repoRoot
  try {
    & $pnpmExecutable infra:up
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    & $pnpmExecutable test:integration tests/integration/semantic-ranking-real-provider.test.ts --reporter=verbose
    exit $LASTEXITCODE
  }
  finally {
    Pop-Location
  }
}
finally {
  $env:Path = $savedPath
  foreach ($name in $configuredNames) {
    $previous = $saved[$name]
    if ($null -eq $previous) { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
    else { [Environment]::SetEnvironmentVariable($name, $previous, 'Process') }
  }
  if ($temporaryKey) {
    Remove-Item Env:SEMANTIC_API_KEY -ErrorAction SilentlyContinue
  }
}
