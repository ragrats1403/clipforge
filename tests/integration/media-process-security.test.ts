import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { extractTranscriptionAudio, generateProxy, generateThumbnail, probeMedia, runProcess, activeMediaProcessCount } from '@clip/video-engine';

const ffmpeg=process.env.FFMPEG_PATH??'ffmpeg',ffprobe=process.env.FFPROBE_PATH??'ffprobe';
let root='',source='';
beforeAll(async()=>{
 root=await mkdtemp(join(tmpdir(),'clip-parser-security-'));source=join(root,'source.mp4');
 await runProcess(ffmpeg,['-nostdin','-y','-v','error','-f','lavfi','-i','color=c=blue:s=160x90:d=1','-f','lavfi','-i','sine=frequency=440:duration=1','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',source],{timeoutMs:20000});
});
afterAll(async()=>{if(root)await rm(root,{recursive:true,force:true});});
it('preserves valid probe, proxy, thumbnail and transcription audio processing',async()=>{
 expect((await probeMedia(ffprobe,source,10000)).videoCodec).toBe('h264');
 const proxy=join(root,'proxy.mp4'),thumbnail=join(root,'thumbnail.jpg'),audio=join(root,'audio.flac');
 await generateProxy(ffmpeg,source,proxy,15000);await generateThumbnail(ffmpeg,source,thumbnail,0.1,10000);await extractTranscriptionAudio(ffmpeg,source,audio,10000);
 expect((await probeMedia(ffprobe,proxy,10000)).videoCodec).toBe('h264');expect((await readFile(thumbnail)).length).toBeGreaterThan(0);expect((await readFile(audio)).subarray(0,4).toString()).toBe('fLaC');
});
it('accepts WebM through the restricted demuxer list',async()=>{
 const webm=join(root,'source.webm');await runProcess(ffmpeg,['-nostdin','-y','-v','error','-i',source,'-c:v','libvpx','-c:a','libvorbis',webm],{timeoutMs:20000});
 expect((await probeMedia(ffprobe,webm,10000)).containerFormat).toContain('matroska');await generateThumbnail(ffmpeg,webm,join(root,'webm.jpg'),0.1,10000);
});
it('rejects malformed media without leaving an active subprocess',async()=>{
 const file=join(root,'malformed.mp4');await writeFile(file,'not media');await expect(probeMedia(ffprobe,file,10000)).rejects.toMatchObject({code:'UNREADABLE_MEDIA'});expect(activeMediaProcessCount()).toBe(0);
});
it('rejects a local concat manifest instead of reading its referenced media',async()=>{
 const manifest=join(root,'manifest.media');await writeFile(manifest,"ffconcat version 1.0\nfile 'source.mp4'\n");
 await expect(probeMedia(ffprobe,manifest,10000)).rejects.toThrow();await expect(generateProxy(ffmpeg,manifest,join(root,'forbidden.mp4'),10000)).rejects.toThrow();
 await expect(readFile(join(root,'forbidden.mp4'))).rejects.toMatchObject({code:'ENOENT'});
});
it('rejects HLS before any network fetch by FFprobe or FFmpeg',async()=>{
 let requests=0;const server=createServer((_q,r)=>{requests++;r.writeHead(404).end();});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 try{const address=server.address();if(!address||typeof address==='string')throw new Error('Missing fixture listener');
 const manifest=join(root,'playlist.media');await writeFile(manifest,`#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nhttp://127.0.0.1:${address.port}/synthetic.ts\n#EXT-X-ENDLIST\n`);
 await expect(probeMedia(ffprobe,manifest,10000)).rejects.toThrow();await expect(generateProxy(ffmpeg,manifest,join(root,'hls.mp4'),10000)).rejects.toThrow();expect(requests).toBe(0);
 }finally{await new Promise<void>((r,j)=>server.close(e=>e?j(e):r()));}
});
