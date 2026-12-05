import{createHash}from'node:crypto';
import{describe,it,expect}from'vitest';
import{verifyPrivateDatabaseOwner,verifyRestoredCounts}from'../../scripts/private-gce-db-checkpoint.mjs';
const session='1234567890abcdef',image='sha256:'+'a'.repeat(64),info={DockerRootDir:'/var/tmp/clipforge-media-isolated-'+session+'/docker-data'};
const container=()=>({Id:'b'.repeat(64),Image:image,Config:{Labels:{'com.docker.compose.project':'clip-google-staging','com.docker.compose.service':'postgres'},Env:['POSTGRES_DB=clip_google_staging','POSTGRES_USER=clip_staging']}});
describe('private database ownership/restore admission, no database execution',()=>{
 it('admits only the session daemon and exact pinned staging database',()=>expect(verifyPrivateDatabaseOwner(session,info,container(),image)).toBe('clip_e2e_restore_'+session));
 it('admits only the deterministically bound separate application daemon',()=>{
  const app=createHash('sha256').update(session+':private-applications').digest('hex').slice(0,16);
  expect(verifyPrivateDatabaseOwner(session,{DockerRootDir:'/var/tmp/clipforge-media-isolated-'+app+'/docker-data'},container(),image,app)).toBe('clip_e2e_restore_'+session);
  expect(()=>verifyPrivateDatabaseOwner(session,info,container(),image,'abcdef0123456789')).toThrow('FOREIGN_DAEMON_SESSION_DENIED');
 });
 it('rejects system daemon even if container labels appear correct',()=>expect(()=>verifyPrivateDatabaseOwner(session,{DockerRootDir:'/var/lib/docker'},container(),image)).toThrow('ORIGINAL_DAEMON_DENIED'));
 it('rejects foreign service, image and database identities',()=>{
  const a=container();a.Config.Labels['com.docker.compose.project']='legacy';expect(()=>verifyPrivateDatabaseOwner(session,info,a,image)).toThrow();
  const b=container();b.Config.Env=['POSTGRES_DB=production'];expect(()=>verifyPrivateDatabaseOwner(session,info,b,image)).toThrow();
  expect(()=>verifyPrivateDatabaseOwner(session,info,container(),'sha256:'+'c'.repeat(64))).toThrow();
 });
 it('requires preserved migrations and actual workflow rows in the restored copy',()=>{
  const before={migrations:24,assets:1,runs:1,artifacts:5};expect(verifyRestoredCounts(before,{...before})).toBe(true);
  expect(()=>verifyRestoredCounts(before,{...before,artifacts:0})).toThrow();expect(()=>verifyRestoredCounts({migrations:24,runs:0},{migrations:24,runs:0})).toThrow();
 });
});
