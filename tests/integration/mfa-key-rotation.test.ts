import { createHash, createHmac, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "@clip/config";
import { createPrismaClient } from "@clip/database";
import { createRedis } from "@clip/queue";
import { MfaService } from "../../apps/api/src/mfa.service.js";
import { rotateMfaKeys } from "../../apps/api/src/mfa-key-rotation.js";


const databaseUrl=process.env.INTEGRATION_DATABASE_URL!,db=createPrismaClient(databaseUrl),redis=createRedis("redis://localhost:6379/1"),keyA=createHash("sha256").update("rotation-test-A").digest("base64"),keyB=createHash("sha256").update("rotation-test-B").digest("base64");
const base={...process.env,NODE_ENV:"test",DATABASE_URL:databaseUrl,REDIS_URL:"redis://localhost:6379/1",S3_ENDPOINT:"http://localhost:9000",S3_REGION:"x",S3_BUCKET:"clip-artifacts",S3_ACCESS_KEY_ID:"x",S3_SECRET_ACCESS_KEY:"x",WEB_ORIGIN:"http://localhost:3000",AUTH_MODE:"session",DEV_AUTH_ENABLED:"false",SESSION_COOKIE_SECURE:"false",MFA_RATE_LIMIT_MAX_ATTEMPTS:"20"};
const configA=loadConfig({...base,MFA_KEY_VERSION:"A",MFA_ENCRYPTION_KEY:keyA}),configB=loadConfig({...base,MFA_KEY_VERSION:"B",MFA_ENCRYPTION_KEY:keyB,MFA_DECRYPTION_KEYS:`A:${keyA}`}),serviceA=new MfaService(db,redis,configA),serviceB=new MfaService(db,redis,configB),ring={activeVersion:"B",activeKey:keyB,decryptionKeys:new Map([["A",keyA],["B",keyB]])};
const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function decode(value:string){let bits="";for(const char of value){const index=alphabet.indexOf(char);bits+=index.toString(2).padStart(5,"0")}const bytes=[];for(let i=0;i+8<=bits.length;i+=8)bytes.push(Number.parseInt(bits.slice(i,i+8),2));return Buffer.from(bytes)}
function totp(secret:string,offset=0){const step=Math.floor(Date.now()/30000)+offset,counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(step));const hash=createHmac("sha1",decode(secret)).update(counter).digest(),position=hash[19]!&15,value=(hash.readUInt32BE(position)&0x7fffffff)%1000000;return value.toString().padStart(6,"0")}
async function fixture(admin=false){const marker=randomUUID(),user=await db.user.create({data:{externalId:`rotation-${marker}`,displayName:"Rotation",email:`rotation-${marker}@example.test`,normalizedEmail:`rotation-${marker}@example.test`,emailVerifiedAt:new Date(),isSystemAdmin:admin}}),session=await db.session.create({data:{userId:user.id,tokenHash:createHash("sha256").update(randomUUID()).digest("hex"),expiresAt:new Date(Date.now()+3600000),assurance:"MFA_REQUIRED",challengeExpiresAt:new Date(Date.now()+600000)}}),setup=await serviceA.begin(user.id),confirmed=await serviceA.confirmEnrollment(user.id,session.id,totp(setup.manualKey),"rotation-test");return{user,secret:setup.manualKey,recoveryCodes:confirmed.recoveryCodes,session:await db.session.findFirstOrThrow({where:{userId:user.id,revokedAt:null},orderBy:{createdAt:"desc"}})}}

describe("MFA encryption-key rotation acceptance",()=>{

 afterAll(async()=>{await db.user.deleteMany({where:{externalId:{startsWith:"rotation-"}}});await redis.quit();await db.$disconnect()});
 it("supports mixed A/B operation, read-only dry-run, interrupted resume, concurrency, and retirement",async()=>{
  const ordinary=await fixture(),admin=await fixture(true),pending=await fixture();
  await db.session.update({where:{id:pending.session.id},data:{stepUpVerifiedAt:new Date()}});const replacement=await serviceA.startReplacement(pending.user.id,pending.session.id);
  const freshMarker=randomUUID(),fresh=await db.user.create({data:{externalId:`rotation-${freshMarker}`,displayName:"Fresh B",email:`rotation-${freshMarker}@example.test`,normalizedEmail:`rotation-${freshMarker}@example.test`,emailVerifiedAt:new Date()}});await serviceB.begin(fresh.id);
  expect(await db.mfaCredential.findUniqueOrThrow({where:{userId:fresh.id}})).toMatchObject({keyVersion:"B"});
  expect((await db.mfaCredential.findUniqueOrThrow({where:{userId:pending.user.id}})).pendingKeyVersion).toBe("A");
  const mixedSession=await db.session.create({data:{userId:ordinary.user.id,tokenHash:createHash("sha256").update(randomUUID()).digest("hex"),expiresAt:new Date(Date.now()+3600000),assurance:"MFA_REQUIRED",challengeExpiresAt:new Date(Date.now()+600000)}});await expect(serviceB.verify(ordinary.user.id,mixedSession.id,{code:totp(ordinary.secret,1)},"mixed")).resolves.toBeTruthy();
  const before=await db.mfaCredential.findMany({where:{userId:{in:[ordinary.user.id,admin.user.id,pending.user.id]}},orderBy:{id:"asc"}}),dry=await rotateMfaKeys(db,ring,{execute:false});expect(dry.oldKeyRetirementSafe).toBe(false);expect(dry.remainingActive).toBeGreaterThanOrEqual(3);expect(dry.remainingPending).toBeGreaterThanOrEqual(1);expect(await db.mfaCredential.findMany({where:{id:{in:before.map(row=>row.id)}},orderBy:{id:"asc"}})).toEqual(before);
  const partial=await rotateMfaKeys(db,ring,{execute:true,limit:1});expect(partial.oldKeyRetirementSafe).toBe(false);const mixed=await db.mfaCredential.groupBy({by:["keyVersion"],where:{userId:{in:[ordinary.user.id,admin.user.id,pending.user.id]}},_count:{_all:true}});expect(mixed.length).toBeGreaterThan(1);
  await Promise.all([rotateMfaKeys(db,ring,{execute:true}),rotateMfaKeys(db,ring,{execute:true})]);const complete=await rotateMfaKeys(db,ring,{execute:true});expect(complete).toMatchObject({candidates:0,remaining:0,oldKeyRetirementSafe:true});
  const after=await db.mfaCredential.findMany({where:{id:{in:before.map(row=>row.id)}}});expect(after.every(row=>row.keyVersion==="B"&&(row.pendingKeyVersion===null||row.pendingKeyVersion==="B"))).toBe(true);for(const row of after){const old=before.find(item=>item.id===row.id)!;if(old.keyVersion==="A")expect(row.encryptedSecret).not.toBe(old.encryptedSecret)}
  const adminSession=await db.session.create({data:{userId:admin.user.id,tokenHash:createHash("sha256").update(randomUUID()).digest("hex"),expiresAt:new Date(Date.now()+3600000),assurance:"MFA_REQUIRED",challengeExpiresAt:new Date(Date.now()+600000)}});await expect(serviceB.verify(admin.user.id,adminSession.id,{code:totp(admin.secret,1)},"post",true)).resolves.toBeTruthy();expect((await db.user.findUniqueOrThrow({where:{id:admin.user.id}})).isSystemAdmin).toBe(true);
  const bOnlyConfig=loadConfig({...base,MFA_KEY_VERSION:"B",MFA_ENCRYPTION_KEY:keyB}),bOnly=new MfaService(db,redis,bOnlyConfig),pendingSession=await db.session.create({data:{userId:pending.user.id,tokenHash:createHash("sha256").update(randomUUID()).digest("hex"),expiresAt:new Date(Date.now()+3600000),assurance:"MFA_REQUIRED",challengeExpiresAt:new Date(Date.now()+600000)}});await expect(bOnly.verify(pending.user.id,pendingSession.id,{code:totp(pending.secret,1)},"retired")).resolves.toBeTruthy();expect(replacement.manualKey).toBeTruthy();expect(await db.mfaRecoveryCode.count({where:{userId:pending.user.id,consumedAt:null}})).toBe(10);
 });
 it("fences a stale rotation scan against a newer pending replacement and safely resumes",async()=>{
  const target=await fixture();await db.session.update({where:{id:target.session.id},data:{stepUpVerifiedAt:new Date()}});await serviceA.startReplacement(target.user.id,target.session.id);
  let release!:()=>void,entered!:()=>void;const ready=new Promise<void>(r=>entered=r),gate=new Promise<void>(r=>release=r);
  const credentials=new Proxy(db.mfaCredential,{get(delegate,property){const value=Reflect.get(delegate,property);if(property==='findMany')return async(...args:unknown[])=>{const rows=await Reflect.apply(value,delegate,args);entered();await gate;return rows};return typeof value==='function'?value.bind(delegate):value}});
  const paused=new Proxy(db,{get(client,property){if(property==='mfaCredential')return credentials;const value=Reflect.get(client,property);return typeof value==='function'?value.bind(client):value}});
  const rotation=rotateMfaKeys(paused,ring,{execute:true});await ready;
  // The stale scan must also be fenced against a legitimate replacement after
  // the shared request cooldown. Do not bypass the limiter to manufacture it.
  let replacement!:Awaited<ReturnType<MfaService['startReplacement']>>;
  try{await expect.poll(async()=>{try{replacement=await serviceA.startReplacement(target.user.id,target.session.id);return true;}catch(error){if((error as {code?:string}).code==='RATE_LIMITED')return false;throw error;}},{timeout:35000,intervals:[100,500,1000]}).toBe(true);}finally{release();}
  expect((await rotation).oldKeyRetirementSafe).toBe(false);
  expect((await rotateMfaKeys(db,ring,{execute:true})).oldKeyRetirementSafe).toBe(true);
  const result=await serviceB.confirmReplacement(target.user.id,target.session.id,totp(replacement.manualKey),'rotation-replacement-race');expect(result.recoveryCodes).toHaveLength(10);expect(await db.mfaCredential.findUniqueOrThrow({where:{userId:target.user.id}})).toMatchObject({keyVersion:'B',pendingEncryptedSecret:null});expect((await rotateMfaKeys(db,ring,{execute:false})).oldKeyRetirementSafe).toBe(true);
 });
 it("fails closed for missing keys, wrong keys, corruption, truncation, and invalid configuration",async()=>{
  const target=await fixture(),credential=await db.mfaCredential.findUniqueOrThrow({where:{userId:target.user.id}}),missingConfig=loadConfig({...base,MFA_KEY_VERSION:"B",MFA_ENCRYPTION_KEY:keyB}),missing=new MfaService(db,redis,missingConfig),session=()=>db.session.create({data:{userId:target.user.id,tokenHash:createHash("sha256").update(randomUUID()).digest("hex"),expiresAt:new Date(Date.now()+3600000),assurance:"MFA_REQUIRED",challengeExpiresAt:new Date(Date.now()+600000)}});
  await expect(missing.verify(target.user.id,(await session()).id,{code:totp(target.secret,1)},"missing")).rejects.toMatchObject({code:"MFA_KEY_UNAVAILABLE"});await expect(rotateMfaKeys(db,{activeVersion:"B",activeKey:keyB,decryptionKeys:new Map([["B",keyB]])},{execute:true})).rejects.toThrow(/Missing configured/);
  const wrong=createHash("sha256").update("wrong").digest("base64");await expect(rotateMfaKeys(db,{activeVersion:"B",activeKey:keyB,decryptionKeys:new Map([["A",wrong],["B",keyB]])},{execute:true})).rejects.toThrow();
  for(const value of [Buffer.from(credential.encryptedSecret,"base64").subarray(0,20).toString("base64"),(()=>{const raw=Buffer.from(credential.encryptedSecret,"base64");raw[15]^=255;return raw.toString("base64")})()]){await db.mfaCredential.update({where:{userId:target.user.id},data:{encryptedSecret:value}});await expect(serviceA.verify(target.user.id,(await session()).id,{code:totp(target.secret,1)},"corrupt")).rejects.toBeTruthy()}
  expect(()=>loadConfig({...base,MFA_ENCRYPTION_KEY:"short",MFA_DECRYPTION_KEYS:"broken"})).toThrow(/MFA/);
 });
});
