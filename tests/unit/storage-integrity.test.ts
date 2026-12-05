import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { S3Client } from '../../packages/storage/node_modules/@aws-sdk/client-s3';
import { S3ObjectStorage } from '@clip/storage';

const storage=new S3ObjectStorage({endpoint:'http://unused.test',bucket:'disposable',region:'test',accessKeyId:'fixture-id',secretAccessKey:'fixture-only-not-a-real-credential',forcePathStyle:true});
let root='';
afterEach(async()=>{vi.restoreAllMocks();if(root)await rm(root,{recursive:true,force:true});root='';});
it.each(['too-long','too-short','wrong-sha','wrong-etag'])('rejects %s before returning a materialized source',async fault=>{
 root=await mkdtemp(join(tmpdir(),'clip-bounded-read-'));const target=join(root,'source');
 const body=Readable.from([Buffer.from(fault==='too-short'?'a':'abcd')]);
 vi.spyOn(S3Client.prototype,'send').mockResolvedValue({Body:body,ContentLength:fault==='too-long'||fault==='too-short'?3:4,ETag:'"bound"'} as never);
 await expect(storage.downloadToFile('source',target,{sizeBytes:fault==='too-long'||fault==='too-short'?3:4,etag:fault==='wrong-etag'?'"other"':'"bound"',...(fault==='wrong-sha'?{sha256:'0'.repeat(64)}:{})})).rejects.toMatchObject({code:'SOURCE_OBJECT_CHANGED'});
});
it('streams a correct bounded SHA-256 read without buffering the media',async()=>{
 root=await mkdtemp(join(tmpdir(),'clip-bounded-read-'));const target=join(root,'source'),body=Buffer.from('abcdef');
 const send=vi.spyOn(S3Client.prototype,'send').mockResolvedValue({Body:Readable.from([body.subarray(0,2),body.subarray(2)]),ContentLength:6,ETag:'"bound"'} as never);
 await storage.downloadToFile('source',target,{sizeBytes:6,etag:'"bound"',sha256:createHash('sha256').update(body).digest('hex')});
 expect(await readFile(target)).toEqual(body);expect(send.mock.calls[0]![0].input).toHaveProperty('IfMatch','"bound"');
});
it('makes declared checksum a required signed header rather than an unenforced query assumption',async()=>{
 const url=new URL(await storage.createSignedUploadUrl('source','video/mp4',60,'0'.repeat(64)));
 expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain('x-amz-checksum-sha256');
 expect(url.searchParams.has('x-amz-checksum-sha256')).toBe(false);
});
it('forwards cancellation to artifact publication and cleanup storage requests',async()=>{
 root=await mkdtemp(join(tmpdir(),'clip-storage-cancel-'));const path=join(root,'output');await writeFile(path,'output');
 const send=vi.spyOn(S3Client.prototype,'send').mockImplementation(async command=>{
  const body=(command as {input:{Body?:Readable}}).input.Body;body?.destroy();return{} as never;
 });
 const signal=new AbortController().signal;
 await storage.putFile('attempt-owned',path,'audio/flac',signal);await storage.deleteObject('attempt-owned',signal);
 expect(send.mock.calls[0]![1]).toEqual({abortSignal:signal});expect(send.mock.calls[1]![1]).toEqual({abortSignal:signal});
});
