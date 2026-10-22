$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$generated=Join-Path $root 'tests/e2e/.generated'
New-Item -ItemType Directory -Force -Path $generated | Out-Null
$wave=Join-Path $generated 'real-ai-speech.wav'
$video=Join-Path $generated 'real-ai-speech.mp4'
if(Test-Path -LiteralPath $video){Write-Output 'Existing original narrated fixture retained';exit 0}
Add-Type -AssemblyName System.Speech
$voice=New-Object System.Speech.Synthesis.SpeechSynthesizer
try{$voice.Rate=0;$voice.SetOutputToWaveFile($wave);$voice.Speak([IO.File]::ReadAllText((Join-Path $root 'tests/fixtures/real-ai-source.txt')))}finally{$voice.Dispose()}
& ffmpeg -hide_banner -loglevel error -f lavfi -i 'testsrc2=size=1280x720:rate=24' -i $wave -shortest -c:v libx264 -preset ultrafast -threads 2 -pix_fmt yuv420p -c:a aac -b:a 128k $video
if($LASTEXITCODE -ne 0){throw 'Speech fixture encoding failed'}
& ffprobe -v error -show_format -show_streams -of json $video
Get-FileHash -Algorithm SHA256 -LiteralPath $video | Select-Object Hash
