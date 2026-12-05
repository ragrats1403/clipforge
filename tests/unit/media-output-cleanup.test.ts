import { describe,it,expect,vi } from 'vitest';
import type { PrismaClient } from '@clip/database';
import type { ObjectStorageProvider } from '@clip/storage';
import { discardUnpublishedAttempt } from '../../workers/jobs/src/media-output.js';
describe('attempt publication cleanup ownership',()=>{
  const key='workspaces/w/final.mp4.attempt-abc-def-'+'a'.repeat(64);
  function fixture(found:unknown){const findFirst=vi.fn().mockResolvedValue(found),deleteObject=vi.fn().mockResolvedValue(undefined);
    return{db:{artifact:{findFirst}} as unknown as PrismaClient,objects:{deleteObject} as unknown as ObjectStorageProvider,findFirst,deleteObject};}
  it('never deletes a canonical key or a different attempt with the same ID prefix',async()=>{const f=fixture(null);
    expect(await discardUnpublishedAttempt(f.db,f.objects,key,'abc')).toBe(false);
    expect(await discardUnpublishedAttempt(f.db,f.objects,'workspaces/w/final.mp4','abc-def')).toBe(false);expect(f.findFirst).not.toHaveBeenCalled();expect(f.deleteObject).not.toHaveBeenCalled();});
  it('removes only the exact owned unreferenced object',async()=>{const f=fixture(null);
    expect(await discardUnpublishedAttempt(f.db,f.objects,key,'abc-def')).toBe(true);expect(f.deleteObject).toHaveBeenCalledWith(key,expect.any(AbortSignal));});
  it('preserves referenced publications',async()=>{const f=fixture({id:'canonical'});
    expect(await discardUnpublishedAttempt(f.db,f.objects,key,'abc-def')).toBe(true);expect(f.deleteObject).not.toHaveBeenCalled();});
  it('preserves publications when DB state is unknown',async()=>{const f=fixture(undefined);
    expect(await discardUnpublishedAttempt(f.db,f.objects,key,'abc-def')).toBe(false);expect(f.deleteObject).not.toHaveBeenCalled();});
});
