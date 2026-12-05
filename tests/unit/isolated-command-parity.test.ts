import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe,it,expect } from 'vitest';
import { buildClipEditRenderArgs, buildFinalCompositionArgs, type FinalCompositionProfile } from '@clip/video-engine';
const profile:FinalCompositionProfile={width:1080,height:1920,videoCodec:'libx264',crf:23,preset:'fast',pixelFormat:'yuv420p',audioCodec:'aac',
  audioBitrate:'128k',audioSampleRate:48000,durationToleranceMs:300,maxOutputBytes:1048576,fontName:'Arial',fontSize:72,maxLineCharacters:30};
describe('native fixed command serialization preserves existing composition/edit behavior (no native security proof)',()=>{
  it.each(['composition','enhanced-composition','clip-edit'] as const)('matches the existing %s crop/trim/audio graph',operation=>{
    const keyframes=[{timestampMs:0,cropX:0,cropY:0,cropWidth:202,cropHeight:360},
      {timestampMs:500,cropX:438,cropY:0,cropWidth:202,cropHeight:360},{timestampMs:1000,cropX:200,cropY:0,cropWidth:202,cropHeight:360}];
    const plan={version:'s2d-media-operations-v2',operation,maxOutputBytes:1048576,startMs:100,endMs:1100,hasAudio:true,crf:23,preset:'fast',
      audioBitrate:'128k',audioSampleRate:48000,sourceWidth:640,sourceHeight:360,width:1080,height:1920,keyframes,captions:'[Script Info]\n[Events]\n'};
    const compiled=JSON.parse(execFileSync(process.platform==='win32'?'python':'python3',[resolve('workers/media-isolation/media_operations.py')],
      {input:JSON.stringify(plan),encoding:'utf8',windowsHide:true,timeout:10000,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}})) as string[];
    const existing=operation==='clip-edit'?buildClipEditRenderArgs('/input/media','/input/captions.ass','/scratch/result.mp4',100,1100,true,640,360,keyframes,profile):
      buildFinalCompositionArgs('/input/media','/input/captions.ass','/scratch/result.mp4',true,640,360,keyframes,profile);
    expect(compiled[compiled.indexOf('-filter_complex')+1]!.replace(":fontsdir='/opt/executor/fonts'",'')).toBe(existing[existing.indexOf('-filter_complex')+1]);
    for(const flag of ['-c:v','-preset','-crf','-pix_fmt','-c:a','-b:a','-ar','-fs'])expect(compiled[compiled.indexOf(flag)+1]).toBe(existing[existing.indexOf(flag)+1]);
  });
});
