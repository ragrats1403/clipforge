import 'dotenv/config';
import { loadConfig } from '@clip/config';
import { createPrismaClient } from '@clip/database';
import { S3ObjectStorage } from '@clip/storage';
import { cutoff, retainTransientRecords, scanOrphans, scanScratch, scratchRoots, type MaintenanceReport } from './maintenance-lib.js';

async function main():Promise<void>{
  const config=loadConfig(),dryRun=!process.argv.includes('--execute'),db=createPrismaClient(config.DATABASE_URL),storage=new S3ObjectStorage({endpoint:config.S3_ENDPOINT,region:config.S3_REGION,bucket:config.S3_BUCKET,accessKeyId:config.S3_ACCESS_KEY_ID,secretAccessKey:config.S3_SECRET_ACCESS_KEY,forcePathStyle:config.S3_FORCE_PATH_STYLE}),now=new Date();
  try{
    await Promise.all([db.$queryRaw`SELECT 1`,storage.healthCheck()]);
    const active=new Set((await db.jobAttempt.findMany({where:{status:'RUNNING'},select:{id:true}})).map(row=>row.id));
    const scratch:MaintenanceReport['scratch']={scanned:0,candidates:[],deleted:[]};
    for(const root of scratchRoots(config)){const part=await scanScratch(root,cutoff(now,config.SCRATCH_RETENTION_HOURS,'hours'),active,dryRun,config.MAINTENANCE_BATCH_SIZE);scratch.scanned+=part.scanned;scratch.candidates.push(...part.candidates);scratch.deleted.push(...part.deleted);}
    const orphans=active.size===0?await scanOrphans(db,storage,cutoff(now,config.ORPHAN_GRACE_PERIOD_HOURS,'hours'),dryRun,config.MAINTENANCE_BATCH_SIZE):{scanned:0,candidates:[],deleted:[]};
    const retention=await retainTransientRecords(db,config,now,dryRun);
    process.stdout.write(`${JSON.stringify({event:'maintenance.complete',dryRun,activeAttemptCount:active.size,orphanScanDeferred:active.size>0,orphans,scratch,retention})}\n`);
  }finally{await db.$disconnect();}
}
main().catch(error=>{process.stderr.write(`${JSON.stringify({event:'maintenance.failed',message:error instanceof Error?error.message:'Unknown maintenance failure'})}\n`);process.exitCode=1;});
