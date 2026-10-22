// Pure presentation acceptance: synthetic black frame, no jobs, credits or database writes.
import {execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {buildCaptionPresentation,CAPTION_PRESENTATION_PROFILES,serializeCaptionPresentationAss} from '../packages/caption-engine/src/index.js';
const container='clip-local-staging-3f1-worker-1',root=resolve('.deploy-test-3f1/phase3g-caption');mkdirSync(root,{recursive:true});
const run=(command:string,args:string[])=>execFileSync(command,args,{stdio:['ignore','pipe','pipe'],timeout:60000});
for(const id of ['CLEAN','BOLD_HIGHLIGHT'] as const){
 const text='But none of that tells you whether a viewer understands your explanation',presentation=buildCaptionPresentation([{id:'cue',sequence:1,startMs:0,endMs:1000,text,sourceStartWordId:'missing',sourceEndWordId:'missing',sourceStartWordIndex:0,sourceEndWordIndex:0}],[],0,1000,CAPTION_PRESENTATION_PROFILES[id]);
 const file=resolve(root,`${id}.ass`),remote=`/tmp/clip-phase3g-${id}`,pixels=resolve(root,`${id}.gray`);writeFileSync(file,serializeCaptionPresentationAss(presentation));
 run('docker',['cp',file,`${container}:${remote}.ass`]);
 run('docker',['exec',container,'ffmpeg','-nostdin','-v','error','-y','-f','lavfi','-i','color=black:s=1080x1920:r=1:d=1','-vf',`ass=${remote}.ass`,'-frames:v','1','-pix_fmt','gray','-f','rawvideo',`${remote}.gray`]);
 run('docker',['cp',`${container}:${remote}.gray`,pixels]);
 const frame=readFileSync(pixels);let minX=1080,maxX=-1,count=0;for(let y=0;y<1920;y++)for(let x=0;x<1080;x++)if(frame[y*1080+x]!>48){minX=Math.min(minX,x);maxX=Math.max(maxX,x);count++}
 const evidence={profile:id,minX,maxX,paintedPixels:count,fontSize:presentation.cues[0]!.fontSize,withinSafeArea:count>100&&minX>=96&&maxX<984};writeFileSync(resolve(root,`${id}.json`),JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence));
 run('ffmpeg',['-nostdin','-v','error','-y','-f','rawvideo','-pix_fmt','gray','-s','1080x1920','-i',pixels,'-frames:v','1',resolve(root,`${id}.png`)]);
 if(!evidence.withinSafeArea)throw new Error('Staging renderer exceeds caption safe area');
}
