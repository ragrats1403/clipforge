param([string]$Image = 'clipforge-s2d-executor:local', [switch]$LifecycleTests)
$ErrorActionPreference = 'Stop'
# This existing-Docker test never provisions an XFS mount or installs a distro.
# These small synthetic fixture limits are test inputs, not production defaults.
$imageId = (& docker image inspect $Image --format '{{.Id}}').Trim()
if ($LASTEXITCODE -ne 0 -or $imageId -notmatch '^sha256:[a-f0-9]{64}$') { throw 'Executor image must already be built' }
$temporaryBase = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$fixtureRoot = Join-Path $temporaryBase ('ClipForgeS2D-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $fixtureRoot | Out-Null
$common = @('run', '--rm', '--pull', 'never', '--network', 'none', '--read-only', '--cap-drop', 'ALL',
  '--security-opt', 'no-new-privileges:true', '--user', '65534:65534', '--pids-limit', '16',
  '--memory', '96m', '--memory-swap', '96m', '--cpus', '0.5', '--ipc', 'none',
  '--tmpfs', '/scratch:rw,noexec,nosuid,nodev,size=8388608,mode=1777')
try {
  $proofText = & docker @common --tmpfs '/input:ro,noexec,nosuid,nodev,size=4096' $imageId --self-test
  if ($LASTEXITCODE -ne 0) { throw 'Executor security self-test failed' }
  $proof = $proofText | ConvertFrom-Json
  if ($proof.landlockAbi -lt 3 -or !$proof.seccomp -or !$proof.projectMutationDenied -or $proof.uid -ne 65534 -or
      $proof.cgroup.memoryBytes -ne 100663296 -or $proof.cgroup.swapBytes -ne 0 -or $proof.cgroup.pids -ne 16 -or $proof.cgroup.cpu -ne 0.5) {
    throw 'Executor boundary or cgroup proof invalid'
  }
  & ffmpeg -nostdin -y -v error -f lavfi -i 'testsrc=size=64x64:rate=10' -t 1 -an -c:v libx264 -pix_fmt yuv420p -f mp4 (Join-Path $fixtureRoot 'media')
  if ($LASTEXITCODE -ne 0) { throw 'Synthetic fixture generation failed' }
  $mount = "type=bind,src=$fixtureRoot,dst=/input,readonly"
  $metadataText = & docker @common --mount $mount $imageId
  if ($LASTEXITCODE -ne 0) { throw 'Confined FFprobe failed' }
  $metadata = $metadataText | ConvertFrom-Json
  if ($metadata.streams[0].width -ne 64 -or [double]$metadata.format.duration -ne 1) { throw 'Probe metadata mismatch' }
  [IO.File]::WriteAllBytes((Join-Path $fixtureRoot 'media'), [Text.Encoding]::UTF8.GetBytes('invalid media'))
  $rejectedOutput = & docker @common --mount $mount $imageId 2>&1
  if ($LASTEXITCODE -eq 0) { throw 'Corrupt media unexpectedly accepted' }
  Write-Output 'PASS: executor self-test, real confined FFprobe, corrupt-media rejection (3 checks). XFS host-chain acceptance NOT RUN.'
  if ($LifecycleTests) {
    $repository = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
    $mounts = @()
    foreach ($relative in @('workers/media-isolation/runtime.py', 'workers/media-isolation/isolated_daemon.py', 'prototypes/media-isolation/operations.py',
        'prototypes/native-xfs/verify.py', 'tests/native')) {
      $sourcePath = Join-Path $repository $relative
      $mounts += @('--mount', "type=bind,src=$sourcePath,dst=/testrepo/$relative,readonly")
    }
    & docker @common --tmpfs '/tmp:rw,noexec,nosuid,nodev,size=16777216,mode=1777' @mounts --entrypoint python3 $imageId -B -m unittest discover -s /testrepo/tests/native -p 'test_media_runtime*.py'
    if ($LASTEXITCODE -ne 0) { throw 'Linux lifecycle unit/process tests failed' }
  }
} finally {
  $resolved = [IO.Path]::GetFullPath($fixtureRoot)
  if ([IO.Path]::GetDirectoryName($resolved).TrimEnd('\','/') -ne $temporaryBase.TrimEnd('\','/') -or
      [IO.Path]::GetFileName($resolved) -notmatch '^ClipForgeS2D-[a-f0-9]{32}$') { throw 'Unsafe test cleanup path' }
  Remove-Item -LiteralPath $resolved -Recurse -Force
}
exit 0
