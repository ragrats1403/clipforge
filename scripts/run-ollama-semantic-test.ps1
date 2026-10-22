[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$ollamaCommand = Get-Command ollama -ErrorAction SilentlyContinue
if ($null -eq $ollamaCommand) {
  $bundledOllama = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'
  if (-not (Test-Path -LiteralPath $bundledOllama)) {
    throw 'Ollama was not found. Install the official Ollama.Ollama package, then rerun this command.'
  }
  $ollamaExecutable = $bundledOllama
}
else {
  $ollamaExecutable = $ollamaCommand.Source
}

$pnpmCommand = Get-Command pnpm -ErrorAction SilentlyContinue
if ($null -eq $pnpmCommand) {
  $bundledPnpm = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\bin\fallback\pnpm.cmd'
  if (-not (Test-Path -LiteralPath $bundledPnpm)) {
    throw 'pnpm was not found. Install Node.js with Corepack/pnpm, restart the terminal, or run this script from Codex.'
  }
  $pnpmExecutable = $bundledPnpm
}
else {
  $pnpmExecutable = $pnpmCommand.Source
}

$savedPath = $env:Path
$pathEntries = @((Split-Path -Parent $pnpmExecutable), (Split-Path -Parent $ollamaExecutable))
$bundledNodeDirectory = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin'
if (Test-Path -LiteralPath $bundledNodeDirectory) { $pathEntries += $bundledNodeDirectory }
$env:Path = (($pathEntries + @($savedPath)) -join [IO.Path]::PathSeparator)

$configuredNames = @('RUN_REAL_SEMANTIC_TESTS','SEMANTIC_PROVIDER','SEMANTIC_MODEL','SEMANTIC_ENDPOINT','SEMANTIC_API_KEY','SEMANTIC_STRUCTURED_OUTPUT_MODE','SEMANTIC_SEED','SEMANTIC_MAX_OUTPUT_TOKENS','SEMANTIC_REASONING_EFFORT')
$saved = @{}
foreach ($name in $configuredNames) { $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }

try {
  Write-Host 'Provider: Local Ollama'
  Write-Host 'Endpoint: http://127.0.0.1:11434/v1/chat/completions'
  Write-Host 'Model: qwen3:8b'
  Write-Host 'Mode: LOCAL'
  Write-Host 'Paid API: NO'
  Write-Host 'Inference: temperature=0 seed=42 reasoning=none max_tokens=1024'

  try { $null = Invoke-RestMethod -Uri 'http://127.0.0.1:11434/api/version' -TimeoutSec 3 }
  catch {
    Start-Process -FilePath $ollamaExecutable -ArgumentList 'serve' -WindowStyle Hidden
    $ready = $false
    foreach ($attempt in 1..12) {
      try { $null = Invoke-RestMethod -Uri 'http://127.0.0.1:11434/api/version' -TimeoutSec 3; $ready = $true; break }
      catch { Start-Sleep -Seconds 2 }
    }
    if (-not $ready) { throw 'Ollama did not become ready at http://127.0.0.1:11434.' }
  }

  $listeners = Get-NetTCPConnection -LocalPort 11434 -State Listen
  if ($listeners.LocalAddress | Where-Object { $_ -notin @('127.0.0.1','::1') }) {
    throw 'Refusing to run because Ollama is listening on a non-loopback address.'
  }

  if (-not ((& $ollamaExecutable list) -match '^qwen3:8b\s')) {
    & $ollamaExecutable pull qwen3:8b
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }

  $warmup = @{model='qwen3:8b';stream=$false;think=$false;messages=@(@{role='user';content='Reply with exactly: ready'})} | ConvertTo-Json -Depth 6
  $null = Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:11434/api/chat' -ContentType 'application/json' -Body $warmup -TimeoutSec 300

  $env:RUN_REAL_SEMANTIC_TESTS = 'true'
  $env:SEMANTIC_PROVIDER = 'openai-compatible'
  $env:SEMANTIC_MODEL = 'qwen3:8b'
  $env:SEMANTIC_ENDPOINT = 'http://127.0.0.1:11434/v1/chat/completions'
  $env:SEMANTIC_API_KEY = 'ollama'
  $env:SEMANTIC_STRUCTURED_OUTPUT_MODE = 'strict-json-schema'
  $env:SEMANTIC_SEED = '42'
  $env:SEMANTIC_MAX_OUTPUT_TOKENS = '1024'
  $env:SEMANTIC_REASONING_EFFORT = 'none'

  Push-Location $repoRoot
  try {
    & $pnpmExecutable infra:up
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    & $pnpmExecutable test:integration tests/integration/semantic-ranking-real-provider.test.ts --reporter=verbose --hookTimeout=600000
    exit $LASTEXITCODE
  }
  finally { Pop-Location }
}
finally {
  $env:Path = $savedPath
  foreach ($name in $configuredNames) {
    $previous = $saved[$name]
    if ($null -eq $previous) { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
    else { [Environment]::SetEnvironmentVariable($name, $previous, 'Process') }
  }
}
