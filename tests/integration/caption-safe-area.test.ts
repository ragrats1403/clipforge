import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {it,expect} from 'vitest';
import {buildCaptionPresentation,CAPTION_PRESENTATION_PROFILES,serializeCaptionPresentationAss} from '@clip/caption-engine';
import {runProcess} from '@clip/video-engine';
it('renders the Phase 3F.1E long caption within the portrait safe area without changing cue timing',async()=>{
 const root=await mkdtemp(join(tmpdir(),'caption-safe-'));
 try{for(const id of ['CLEAN','BOLD_HIGHLIGHT'] as const){
  const text='But none of that tells you whether a viewer understands your explanation',presentation=buildCaptionPresentation([{id:'cue',sequence:1,startMs:0,endMs:1000,text,sourceStartWordId:'missing',sourceEndWordId:'missing',sourceStartWordIndex:0,sourceEndWordIndex:0}],[],0,1000,CAPTION_PRESENTATION_PROFILES[id]);
  expect(presentation.cues[0]).toMatchObject({startMs:0,endMs:1000});
  const ass=join(root,'caption.ass'),pixels=join(root,'frame.gray');await writeFile(ass,serializeCaptionPresentationAss(presentation));
  const escaped=ass.replaceAll('\\','/').replace(':','\\:');
  await runProcess('ffmpeg',['-nostdin','-v','error','-y','-f','lavfi','-i','color=black:s=1080x1920:r=1:d=1','-vf',`ass='${escaped}'`,'-frames:v','1','-pix_fmt','gray','-f','rawvideo',pixels],{timeoutMs:30000});
  const frame=await readFile(pixels);let minX=1080,maxX=-1,count=0;for(let y=0;y<1920;y++)for(let x=0;x<1080;x++)if(frame[y*1080+x]!>48){minX=Math.min(minX,x);maxX=Math.max(maxX,x);count++}
  expect(count).toBeGreaterThan(100);expect(minX).toBeGreaterThanOrEqual(96);expect(maxX).toBeLessThan(984);
  await mkdir('test-results/phase3g-caption',{recursive:true});
  await writeFile(`test-results/phase3g-caption/${id}.json`,JSON.stringify({minX,maxX,paintedPixels:count,fontSize:presentation.cues[0]!.fontSize,lines:presentation.cues[0]!.lines}));
  await runProcess('ffmpeg',['-nostdin','-v','error','-y','-f','rawvideo','-pix_fmt','gray','-s','1080x1920','-i',pixels,'-frames:v','1',`test-results/phase3g-caption/${id}.png`],{timeoutMs:30000});
 }}finally{await rm(root,{recursive:true,force:true})}
},90000);
