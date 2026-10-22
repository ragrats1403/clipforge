$ErrorActionPreference = 'Stop'
& powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'setup-reframe-model.ps1')
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$env:RUN_REAL_REFRAME_TESTS = 'true'
$env:REFRAME_PROVIDER = 'local-onnx-face'
$env:REFRAME_MODEL_PATH = (Resolve-Path (Join-Path $PSScriptRoot '..\.models\reframe\version-RFB-320.onnx')).Path
$env:REFRAME_MODEL_SHA256 = '34cd7e60aeff28744c657de7a3dc64e872d506741de66987f3426f2b79f88017'
$env:REFRAME_DETECTION_CONFIDENCE = '0.7'
$env:REFRAME_MAX_DETECTIONS = '10'
$env:REFRAME_EXECUTION_PROVIDER = 'cpu'
& pnpm infra:up
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& pnpm test:integration tests/integration/reframe.test.ts tests/integration/reframe-provider-real.test.ts --reporter=verbose
exit $LASTEXITCODE
