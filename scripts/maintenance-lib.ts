import { lstat, readdir, rm } from 'node:fs/promises';
import { basename, resolve, sep } from 'node:path';
import type { AppConfig } from '@clip/config';
import type { PrismaClient } from '@clip/database';
import type { ObjectStorageProvider } from '@clip/storage';

export interface MaintenanceReport { dryRun: boolean; orphans: { scanned: number; candidates: string[]; deleted: string[] }; scratch: { scanned: number; candidates: string[]; deleted: string[] }; retention: Record<string, number>; }
export function cutoff(now: Date, amount: number, unit: 'hours'|'days'): Date { return new Date(now.getTime()-amount*(unit==='hours'?3_600_000:86_400_000)); }
export function isSafeScratchChild(root: string, candidate: string): boolean { const base=resolve(root), child=resolve(candidate); return child.startsWith(`${base}${sep}`)&&child!==base; }
export async function scanScratch(root: string, before: Date, activeAttemptIds: ReadonlySet<string>, dryRun: boolean, maximum: number): Promise<MaintenanceReport['scratch']> {
  const result={scanned:0,candidates:[] as string[],deleted:[] as string[]};let entries;
  try{entries=await readdir(root,{withFileTypes:true});}catch{return result;}
  for(const entry of entries.slice(0,maximum)){if(!entry.isDirectory()||entry.isSymbolicLink())continue;result.scanned++;const path=resolve(root,entry.name);if(!isSafeScratchChild(root,path))continue;const details=await lstat(path);if(details.isSymbolicLink()||details.mtime>=before||[...activeAttemptIds].some(id=>entry.name.includes(id)))continue;result.candidates.push(entry.name);if(!dryRun){await rm(path,{recursive:true,force:false});result.deleted.push(entry.name);}}
  return result;
}
export async function scanOrphans(db: PrismaClient, storage: ObjectStorageProvider, before: Date, dryRun: boolean, maximum: number): Promise<MaintenanceReport['orphans']> {
  const result={scanned:0,candidates:[] as string[],deleted:[] as string[]};
  const objects=await storage.listObjects('workspaces/',maximum);result.scanned=objects.length;
  for(const object of objects){if(object.lastModified>=before)continue;
    const [asset,artifact]=await Promise.all([db.videoAsset.findUnique({where:{storageKey:object.key},select:{id:true}}),db.artifact.findUnique({where:{storageProvider_storageKey:{storageProvider:'s3-compatible',storageKey:object.key}},select:{id:true}})]);
    if(asset||artifact)continue;result.candidates.push(object.key);if(!dryRun){await storage.deleteObject(object.key);result.deleted.push(object.key);}
  }
  return result;
}
async function boundedDelete<T extends { id: string }>(find:()=>Promise<T[]>,remove:(ids:string[])=>Promise<unknown>,dryRun:boolean):Promise<number>{const rows=await find();if(!dryRun&&rows.length)await remove(rows.map(row=>row.id));return rows.length;}
export async function retainTransientRecords(db: PrismaClient, config: AppConfig, now: Date, dryRun: boolean): Promise<Record<string,number>> {
  const take=config.MAINTENANCE_BATCH_SIZE;
  const email=await boundedDelete(()=>db.emailDelivery.findMany({where:{createdAt:{lt:cutoff(now,config.EMAIL_DELIVERY_RETENTION_DAYS,'days')},status:{in:['SENT','FAILED']}},take,select:{id:true}}),ids=>db.emailDelivery.deleteMany({where:{id:{in:ids}}}),dryRun);
  const tokens=await boundedDelete(()=>db.accountActionToken.findMany({where:{expiresAt:{lt:cutoff(now,config.ACTION_TOKEN_RETENTION_DAYS,'days')}},take,select:{id:true}}),ids=>db.accountActionToken.deleteMany({where:{id:{in:ids}}}),dryRun);
  const sessions=await boundedDelete(()=>db.session.findMany({where:{OR:[{expiresAt:{lt:cutoff(now,config.SESSION_RETENTION_DAYS,'days')}},{revokedAt:{lt:cutoff(now,config.SESSION_RETENTION_DAYS,'days')}}]},take,select:{id:true}}),ids=>db.session.deleteMany({where:{id:{in:ids}}}),dryRun);
  const reservations=await boundedDelete(()=>db.usageReservation.findMany({where:{status:{in:['RELEASED','EXPIRED','SETTLED']},updatedAt:{lt:cutoff(now,config.USAGE_RESERVATION_RETENTION_DAYS,'days')}},take,select:{id:true}}),ids=>db.usageReservation.deleteMany({where:{id:{in:ids}}}),dryRun);
  const outbox=await boundedDelete(()=>db.outboxEvent.findMany({where:{status:'PUBLISHED',publishedAt:{lt:cutoff(now,config.OUTBOX_RETENTION_DAYS,'days')}},take,select:{id:true}}),ids=>db.outboxEvent.deleteMany({where:{id:{in:ids}}}),dryRun);
  return{emailDeliveries:email,accountActionTokens:tokens,sessions,usageReservations:reservations,publishedOutboxEvents:outbox};
}
export function scratchRoots(config: AppConfig): string[] { return [...new Set([config.MAINTENANCE_SCRATCH_ROOT,config.MEDIA_TEMP_DIR,config.RENDER_TEMP_DIR,config.REFRAME_TEMP_DIR,config.FINAL_COMPOSITION_TEMP_DIR,config.ENHANCED_COMPOSITION_TEMP_DIR].map(value=>resolve(value)))]; }
export function safeObjectName(key: string): string { return basename(key).slice(0,100); }
