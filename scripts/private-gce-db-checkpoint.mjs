// Future authorized private E2E only. Never targets the original daemon/database.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,lstat,realpath,writeFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Buffer} from 'node:buffer';
import process from 'node:process';
import console from 'node:console';
const need=(ok,code)=>{if(!ok)throw Error(code);};
export function verifyPrivateDatabaseOwner(session,info,container,image,daemonSession=session) {
  need(/^[a-f0-9]{16}$/.test(session) && /^sha256:[a-f0-9]{64}$/.test(image??''),'EXPLICIT_DB_IDENTITY_REQUIRED');
  need(daemonSession===session||daemonSession===createHash('sha256').update(session+':private-applications').digest('hex').slice(0,16),'FOREIGN_DAEMON_SESSION_DENIED');
  need(info.DockerRootDir==='/var/tmp/clipforge-media-isolated-'+daemonSession+'/docker-data','ORIGINAL_DAEMON_DENIED');
  need(/^[a-f0-9]{64}$/.test(container.Id??'') && container.Image===image &&
    container.Config?.Labels?.['com.docker.compose.project']==='clip-google-staging' &&
    container.Config?.Labels?.['com.docker.compose.service']==='postgres','FOREIGN_DATABASE_DENIED');
  const env=container.Config.Env??[];
  need(env.includes('POSTGRES_DB=clip_google_staging') && env.includes('POSTGRES_USER=clip_staging'),'FOREIGN_DATABASE_DENIED');
  return 'clip_e2e_restore_'+session;
}
export function verifyRestoredCounts(before,after) {
  need(JSON.stringify(before)===JSON.stringify(after) && Number(before.migrations)===24 && Number(before.runs)>0,
    'RESTORE_INVARIANTS_FAILED');
  return true;
}
async function protectedDirectory(path) {
  need(await realpath(path)===path,'UNSAFE_BACKUP_PATH');
  let current=path;
  while(true){const s=await lstat(current);need(!s.isSymbolicLink()&&s.uid===0&&!(s.mode&0o022),'UNSAFE_BACKUP_PATH');
    const parent=dirname(current);if(parent===current)break;current=parent;}
}
async function main() {
  need(process.platform==='linux' && process.getuid?.()===0,'LOCAL_CAPABILITY_UNAVAILABLE');
  const args=process.argv.slice(2),option=key=>args[args.indexOf(key)+1];
  need(args.includes('--execute-owned-checkpoint') && args.includes('--session') && args.includes('--container') && args.includes('--postgres-image-id'),'EXPLICIT_DB_CHECKPOINT_INPUTS_REQUIRED');
  const session=option('--session'),container=option('--container'),image=option('--postgres-image-id'),daemonSession=args.includes('--daemon-session')?option('--daemon-session'):session;
  need(daemonSession===session||daemonSession===createHash('sha256').update(session+':private-applications').digest('hex').slice(0,16),'FOREIGN_DAEMON_SESSION_DENIED');
  need(/^[a-f0-9]{16}$/.test(session) && /^[a-f0-9]{64}$/.test(container),'EXPLICIT_DB_IDENTITY_REQUIRED');
  const root='/var/lib/clipforge-private-e2e-'+session;await protectedDirectory(root);
  const docker=(...values)=>execFileSync('/usr/bin/docker',['--config','/run/clipforge-media-isolated-'+daemonSession+'/client',
    '--host','unix:///run/clipforge-media-isolated-'+daemonSession+'/docker.sock',...values],{timeout:60000,maxBuffer:256*1024*1024,stdio:['pipe','pipe','pipe']});
  const inspect=JSON.parse(docker('inspect',container).toString());
  const restored=verifyPrivateDatabaseOwner(session,JSON.parse(docker('info','--format','{{json .}}').toString()),inspect[0],image,daemonSession);
  const out=root+'/evidence/db';await mkdir(out,{recursive:true,mode:0o700});await protectedDirectory(out);
  const sql=`SELECT json_build_object('migrations',(SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL),'assets',(SELECT count(*) FROM "VideoAsset"),'runs',(SELECT count(*) FROM "ProjectWorkflowRun"),'artifacts',(SELECT count(*) FROM "Artifact"));`;
  const counts=db=>JSON.parse(execFileSync('/usr/bin/docker',['--config','/run/clipforge-media-isolated-'+daemonSession+'/client',
    '--host','unix:///run/clipforge-media-isolated-'+daemonSession+'/docker.sock','exec','-i',container,'psql','-v','ON_ERROR_STOP=1','-U','clip_staging','-d',db,'-At'],{input:sql,timeout:30000,stdio:['pipe','pipe','pipe']}).toString());
  const before=counts('clip_google_staging');
  const dump=docker('exec',container,'pg_dump','-U','clip_staging','-d','clip_google_staging','-Fc','--no-owner','--no-acl');
  need(dump.length>0,'BACKUP_EMPTY');await writeFile(out+'/postgres.dump',dump,{flag:'wx',mode:0o600});
  // createdb refuses a collision. Never DROP an existing database or replay a restore.
  docker('exec',container,'createdb','-U','clip_staging',restored);
  execFileSync('/usr/bin/docker',['--config','/run/clipforge-media-isolated-'+daemonSession+'/client','--host',
    'unix:///run/clipforge-media-isolated-'+daemonSession+'/docker.sock','exec','-i',container,'pg_restore','-U','clip_staging','-d',restored,
    '--no-owner','--no-acl','--exit-on-error'],{input:dump,timeout:60000,maxBuffer:1024*1024,stdio:['pipe','pipe','pipe']});
  const after=counts(restored);verifyRestoredCounts(before,after);
  const proof={status:'OWNED_PRIVATE_BACKUP_RESTORE_PASS',session,containerId:container,postgresImage:image,before,after,
    dumpSha256:createHash('sha256').update(dump).digest('hex'),dumpBytes:Buffer.byteLength(dump),originalDatabaseTouched:false};
  await writeFile(out+'/restore-proof.json',JSON.stringify(proof,null,2),{flag:'wx',mode:0o600});console.log(JSON.stringify(proof));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
  main().catch(()=>{console.error('OWNED_PRIVATE_DB_CHECKPOINT_FAILED; retain evidence; no automatic DROP/replay');process.exitCode=1;});
