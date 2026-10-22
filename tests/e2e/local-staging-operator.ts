import { execFileSync } from 'node:child_process';

export function stagingOperation<T>(body: string): T {
  const project = execFileSync('docker', ['inspect', 'clip-local-staging-3f1-api-1', '--format', '{{index .Config.Labels "com.docker.compose.project"}}'], { encoding: 'utf8' }).trim();
  if (project !== 'clip-local-staging-3f1') throw new Error('Refusing unowned container');
  const source = `import {createPrismaClient} from '@clip/database';
import {loadConfig} from '@clip/config';import {CreditService} from './dist/credit.service.js';
import {JobsService} from './dist/jobs.service.js';import {S3ObjectStorage} from '@clip/storage';
import {randomUUID} from 'node:crypto';import {STAGES,PLAN_CATALOG,CREDIT_ACCOUNTING_VERSION,sourceProcessingCreditUnits} from '@clip/shared';
const u=new URL(process.env.DATABASE_URL);
if(u.hostname!=='postgres'||u.pathname!=='/clip_staging_3f1'||process.env.S3_BUCKET!=='clip-local-staging-3f1'||process.env.QUEUE_NAMESPACE!=='local-staging-3f1'||process.env.BILLING_ENABLED!=='true')throw new Error('Unsafe staging fixture target');
const db=createPrismaClient(process.env.DATABASE_URL),config=loadConfig(),credits=new CreditService(db,config);
const storage=new S3ObjectStorage({endpoint:config.S3_ENDPOINT,region:config.S3_REGION,bucket:config.S3_BUCKET,accessKeyId:config.S3_ACCESS_KEY_ID,secretAccessKey:config.S3_SECRET_ACCESS_KEY,forcePathStyle:true});
try{const result=await(async()=>{${body}})();console.log(JSON.stringify(result,(_key,value)=>typeof value==='bigint'?value.toString():value));}catch(error){console.error('Isolated fixture operation failed: '+(error.code??error.name??'unknown'));process.exitCode=1;}finally{await db.$disconnect()}`;
  return JSON.parse(execFileSync('docker', ['exec', '-i', 'clip-local-staging-3f1-api-1', 'node', '--input-type=module'], { input: source, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }));
}
