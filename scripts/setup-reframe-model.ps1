$ErrorActionPreference = 'Stop'
$modelUrl = 'https://huggingface.co/onnxmodelzoo/version-RFB-320/resolve/6fd293d22b523ec88959f104b8eef5395e3adfbc/version-RFB-320.onnx'
$expectedSha256 = '34cd7e60aeff28744c657de7a3dc64e872d506741de66987f3426f2b79f88017'
$modelDirectory = Join-Path $PSScriptRoot '..\.models\reframe'
$modelPath = Join-Path $modelDirectory 'version-RFB-320.onnx'
$fixtureDirectory = Join-Path $PSScriptRoot '..\.models\reframe-fixtures'
$fixtureImage = Join-Path $fixtureDirectory 'alan-bean-public-domain.jpg'
$fixtureVideo = Join-Path $fixtureDirectory 'moving-face.mp4'
$twoFaceVideo = Join-Path $fixtureDirectory 'two-face.mp4'
$temporaryFaceVideo = Join-Path $fixtureDirectory 'temporary-face.mp4'
$noFaceVideo = Join-Path $fixtureDirectory 'no-face.mp4'
$portraitFaceVideo = Join-Path $fixtureDirectory 'portrait-face.mp4'
$portraitImage = Join-Path $fixtureDirectory 'portrait-face.jpg'
$fixtureUrl = 'https://upload.wikimedia.org/wikipedia/commons/1/1b/Alan_Bean_NASA_portrait_%28S69-38859%29.jpg'
$fixtureSha256 = 'e1da7967ceba95884a169011a3b85f180e1022b1e307eb2b702a6581e14f8c2b'
function Get-Sha256([string]$Path) {
  $stream = [System.IO.File]::OpenRead($Path)
  try {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { return ([System.BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
  } finally { $stream.Dispose() }
}

New-Item -ItemType Directory -Force -Path $modelDirectory | Out-Null
$modelReady = $false
if (Test-Path -LiteralPath $modelPath) {
  $actual = Get-Sha256 $modelPath
  if ($actual -eq $expectedSha256) {
    Write-Host "UltraFace model already verified at $modelPath"
    $modelReady = $true
  } else {
    Remove-Item -LiteralPath $modelPath
  }
}

if (-not $modelReady) {
  $temporaryPath = "$modelPath.download"
  try {
    Invoke-WebRequest -Uri $modelUrl -OutFile $temporaryPath
    $actual = Get-Sha256 $temporaryPath
    if ($actual -ne $expectedSha256) { throw "Model checksum mismatch. Expected $expectedSha256, received $actual" }
    Move-Item -LiteralPath $temporaryPath -Destination $modelPath -Force
    Write-Host "Downloaded and verified UltraFace model at $modelPath"
  } finally {
    if (Test-Path -LiteralPath $temporaryPath) { Remove-Item -LiteralPath $temporaryPath -Force }
  }
}

New-Item -ItemType Directory -Force -Path $fixtureDirectory | Out-Null
if (-not (Test-Path -LiteralPath $fixtureImage) -or (Get-Sha256 $fixtureImage) -ne $fixtureSha256) {
  $fixtureDownload = "$fixtureImage.download"
  try {
    Invoke-WebRequest -Uri $fixtureUrl -Headers @{ 'User-Agent' = 'clip-platform-development-fixture/1.0' } -OutFile $fixtureDownload
    if ((Get-Sha256 $fixtureDownload) -ne $fixtureSha256) { throw 'Fixture checksum mismatch' }
    Move-Item -LiteralPath $fixtureDownload -Destination $fixtureImage -Force
  } finally { if (Test-Path -LiteralPath $fixtureDownload) { Remove-Item -LiteralPath $fixtureDownload -Force } }
}
if (-not (Test-Path -LiteralPath $fixtureVideo)) {
  & ffmpeg -nostdin -y -v error -loop 1 -i $fixtureImage -f lavfi -i 'color=c=gray:s=640x360:r=10:d=5' -filter_complex "[0:v]scale=-2:360[fg];[1:v][fg]overlay=x='(W-w)*t/5':y=0:shortest=1" -t 5 -c:v libx264 -pix_fmt yuv420p $fixtureVideo
  if ($LASTEXITCODE -ne 0) { throw 'FFmpeg failed to create the rights-safe detector fixture' }
}
Write-Host "Prepared public-domain NASA face fixture at $fixtureVideo"
if (-not (Test-Path -LiteralPath $twoFaceVideo)) {
  & ffmpeg -nostdin -y -v error -loop 1 -i $fixtureImage -f lavfi -i 'color=c=gray:s=640x360:r=10:d=2' -filter_complex '[0:v]scale=-2:300,split=2[left][right];[1:v][left]overlay=x=0:y=30[tmp];[tmp][right]overlay=x=W-w:y=30:shortest=1' -t 2 -c:v libx264 -pix_fmt yuv420p $twoFaceVideo
  if ($LASTEXITCODE -ne 0) { throw 'FFmpeg failed to create the two-face fixture' }
}
if (-not (Test-Path -LiteralPath $temporaryFaceVideo)) {
  & ffmpeg -nostdin -y -v error -loop 1 -i $fixtureImage -f lavfi -i 'color=c=gray:s=640x360:r=10:d=3' -filter_complex "[0:v]scale=-2:360[fg];[1:v][fg]overlay=x=(W-w)/2:y=0:enable='not(between(t,1,2))':shortest=1" -t 3 -c:v libx264 -pix_fmt yuv420p $temporaryFaceVideo
  if ($LASTEXITCODE -ne 0) { throw 'FFmpeg failed to create the temporary-loss fixture' }
}
if (-not (Test-Path -LiteralPath $noFaceVideo)) {
  & ffmpeg -nostdin -y -v error -f lavfi -i 'color=c=blue:s=640x360:r=10:d=2' -t 2 -c:v libx264 -pix_fmt yuv420p $noFaceVideo
  if ($LASTEXITCODE -ne 0) { throw 'FFmpeg failed to create the no-face fixture' }
}
if (-not (Test-Path -LiteralPath $portraitImage)) {
  & ffmpeg -nostdin -y -v error -i $fixtureImage -frames:v 1 -vf 'scale=w=360:h=640:force_original_aspect_ratio=decrease,pad=360:640:(ow-iw)/2:(oh-ih)/2:black' $portraitImage
  if ($LASTEXITCODE -ne 0) { throw 'FFmpeg failed to create the portrait image fixture' }
}
if (-not (Test-Path -LiteralPath $portraitFaceVideo) -or (Get-Item -LiteralPath $portraitFaceVideo).Length -eq 0) {
  & ffmpeg -nostdin -y -v error -loop 1 -i $portraitImage -t 2 -r 10 -c:v libx264 -pix_fmt yuv420p $portraitFaceVideo
  if ($LASTEXITCODE -ne 0) { throw 'FFmpeg failed to create the portrait fixture' }
}
