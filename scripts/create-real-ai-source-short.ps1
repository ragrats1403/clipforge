$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$generated=Join-Path $root 'tests/e2e/.generated'
$wave=Join-Path $generated 'real-ai-short.wav'
$video=Join-Path $generated 'real-ai-short.mp4'
if(Test-Path -LiteralPath $video){Write-Output 'Existing short original speech fixture retained';exit 0}
Add-Type -AssemblyName System.Speech
$voice=New-Object System.Speech.Synthesis.SpeechSynthesizer
$prompt=New-Object System.Speech.Synthesis.PromptBuilder
foreach($paragraph in ([IO.File]::ReadAllText((Join-Path $root 'tests/fixtures/real-ai-source-short.txt')) -split '\r?\n\r?\n')){$prompt.AppendText($paragraph);$prompt.AppendBreak([TimeSpan]::FromSeconds(1))}
try{$voice.Rate=0;$voice.SetOutputToWaveFile($wave);$voice.Speak($prompt)}finally{$voice.Dispose()}
& ffmpeg -hide_banner -loglevel error -f lavfi -i 'testsrc2=size=1280x720:rate=12' -i $wave -shortest -c:v libx264 -crf 35 -preset veryfast -threads 2 -pix_fmt yuv420p -c:a aac -b:a 96k $video
if($LASTEXITCODE -ne 0){throw 'Short speech fixture encoding failed'}
& ffprobe -v error -show_entries format=duration,size -of json $video
