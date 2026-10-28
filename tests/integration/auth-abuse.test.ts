import { createHash, createHmac, randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createRedis } from '@clip/queue';
import { createPrismaClient } from '@clip/database';
import { loadConfig } from '@clip/config';
import { enforceAuthLimit } from '../../apps/api/src/auth-rate-limit.js';
import { AuthService } from '../../apps/api/src/auth.service.js';
import { MfaService } from '../../apps/api/src/mfa.service.js';

const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: process.env.INTEGRATION_DATABASE_URL!, REDIS_URL: 'redis://localhost:6379/1', S3_ENDPOINT: 'http://localhost:9000', S3_REGION: 'x', S3_BUCKET: 'clip-test', S3_ACCESS_KEY_ID: 'x', S3_SECRET_ACCESS_KEY: 'x', WEB_ORIGIN: 'http://localhost:3000', AUTH_MODE: 'session', DEV_AUTH_ENABLED: 'false', MFA_RATE_LIMIT_MAX_ATTEMPTS: '4', MFA_RATE_LIMIT_WINDOW_SECONDS: '30', MFA_ENCRYPTION_KEY: createHash('sha256').update('isolated-s1-test-key').digest('base64') });
const a = createRedis(config.REDIS_URL), b = createRedis(config.REDIS_URL), db = createPrismaClient(config.DATABASE_URL);
const runId = randomUUID();
function policy(kind = randomUUID(), attempts = 3, windowSeconds = 30) { return { kind: `s1-${runId}-${kind}`, account: randomUUID(), ip: randomUUID(), attempts, windowSeconds }; }
function otp(secret: string, shift=0) {
  const bits = [...secret].map(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const bytes = Buffer.from(bits.match(/.{8}/g)!.map(v => parseInt(v, 2))), counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)+shift));
  const h = createHmac('sha1', bytes).update(counter).digest(), offset = h[19]! & 15;
  return ((h.readUInt32BE(offset) & 0x7fffffff) % 1000000).toString().padStart(6, '0');
}
afterAll(async () => { await a.quit(); await b.quit(); await db.$disconnect(); });
describe('atomic distributed authentication limits', () => {
  it('enforces the real login account budget across instances and restores legitimate password login', async () => {
    const short = {...config, AUTH_RATE_LIMIT_MAX_ATTEMPTS:2, AUTH_RATE_LIMIT_WINDOW_SECONDS:1};
    const first = new AuthService(db,a,short), second = new AuthService(db,b,short);
    const email=`s1-login-${randomUUID()}@example.test`, password='legitimate integration password';
    await first.register({email,password,displayName:'S1 login'},randomUUID(),'vitest');
    for(const [service,ip] of [[first,'login-network-a'],[second,'login-network-b']] as const)
      await expect(service.login({email:email.toUpperCase(),password:'incorrect integration password'},ip,'vitest')).rejects.toMatchObject({code:'INVALID_CREDENTIALS'});
    await expect(first.login({email,password},'login-network-c','vitest')).rejects.toMatchObject({code:'RATE_LIMITED',status:429});
    await expect.poll(async()=>{try{return (await second.login({email,password},'login-network-d','vitest')).next;}catch{return 'limited';}},{timeout:2500}).toBe('VERIFY_EMAIL');
  });
  it('prevents enrollment-secret churn across API instances and IPs', async () => {
    const auth=new AuthService(db,a,config), first=new MfaService(db,a,config),second=new MfaService(db,b,config);
    const user=await auth.register({email:`s1-enrollment-${randomUUID()}@example.test`,password:'enrollment integration password',displayName:'S1 setup'},randomUUID(),'vitest');
    await db.user.update({where:{id:user.user.id},data:{emailVerifiedAt:new Date()}});
    await first.begin(user.user.id,'enroll-a');
    const before=await db.mfaCredential.findUniqueOrThrow({where:{userId:user.user.id}});
    await expect(second.begin(user.user.id,'enroll-b')).rejects.toMatchObject({code:'RATE_LIMITED',status:429});
    expect((await db.mfaCredential.findUniqueOrThrow({where:{userId:user.user.id}})).encryptedSecret).toBe(before.encryptedSecret);
  });
  it('admits exactly the account allowance across instances and changing IPs', async () => {
    const p = policy();
    const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => enforceAuthLimit(i%2 ? a : b, config, { ...p, ip: `network-${i}` })));
    expect(results.filter(v => v.status === 'fulfilled')).toHaveLength(3);
    for (const result of results) if (result.status === 'rejected') expect(result.reason).toMatchObject({ code: 'RATE_LIMITED', status: 429 });
  });
  it('limits one network even when account identities change', async () => {
    const p = policy('network', 1);
    const results = await Promise.allSettled(Array.from({ length: 25 }, (_, i) => enforceAuthLimit(a, config, { ...p, account: `account-${i}` })));
    expect(results.filter(v => v.status === 'fulfilled')).toHaveLength(20);
  });
  it('caps global work without an indefinite lockout', async () => {
    const p = policy('global', 1);
    const results = await Promise.allSettled(Array.from({ length: 505 }, (_, i) => enforceAuthLimit(i%2 ? a : b, config, { ...p, account: `account-${i}`, ip: `ip-${i}` })));
    expect(results.filter(v => v.status === 'fulfilled')).toHaveLength(500);
  });
  it('repairs a non-expiring exhausted counter without extending a normal window', async () => {
    const p=policy('repair',1,1),database=new URL(config.DATABASE_URL);
    const key=`auth-abuse:{${createHash('sha256').update(database.host+database.pathname).digest('hex')}}:${p.kind}:account:${createHash('sha256').update(p.account).digest('hex')}`;
    await a.set(key,1);
    await expect(enforceAuthLimit(b,config,p)).rejects.toMatchObject({status:429});
    expect(await a.pttl(key)).toBeGreaterThan(0);
    await expect.poll(async()=>{try{await enforceAuthLimit(a,config,p);return true;}catch{return false;}},{timeout:2500}).toBe(true);
  });
  it('enforces request cooldown atomically and permits recovery after expiry', async () => {
    const p = { ...policy('cooldown', 10, 5), cooldownSeconds: 1 };
    const results = await Promise.allSettled([enforceAuthLimit(a, config, p), enforceAuthLimit(b, config, { ...p, ip: 'other-network' })]);
    expect(results.filter(v => v.status === 'fulfilled')).toHaveLength(1);
    await expect.poll(async () => { try { await enforceAuthLimit(a, config, p); return true; } catch { return false; } }, { timeout: 2500 }).toBe(true);
  });
  it('keeps atomic TTLs, does not extend blocked windows and restores allowance', async () => {
    const p = policy('expiry', 1, 1);
    await enforceAuthLimit(a, config, p);
    const prefix = `auth-abuse:{${createHash('sha256').update(new URL(config.DATABASE_URL).host + new URL(config.DATABASE_URL).pathname).digest('hex')}}:${p.kind}`;
    const keys = await a.keys(`${prefix}:*`);
    expect(keys).toHaveLength(3);
    for (const key of keys) expect(await a.pttl(key)).toBeGreaterThan(0);
    const before = await a.pttl(keys[0]!);
    await expect(enforceAuthLimit(b, config, p)).rejects.toMatchObject({ status: 429 });
    expect(await a.pttl(keys[0]!)).toBeLessThanOrEqual(before);
    await expect.poll(async () => { try { await enforceAuthLimit(a, config, p); return true; } catch { return false; } }, { timeout: 2500 }).toBe(true);
  });
  it('bounds replacement guesses across IPs and leaves the original factor usable', async () => {
    const auth = new AuthService(db, a, config), mfa = new MfaService(db, a, config);
    const user = await auth.register({ email: `s1-${randomUUID()}@example.test`, displayName: 'Disposable S1', password: 'disposable integration password' }, randomUUID(), 'vitest');
    await db.user.update({ where: { id: user.user.id }, data: { emailVerifiedAt: new Date() } });
    const setup = await mfa.begin(user.user.id, 'setup'), enrolled = await mfa.confirmEnrollment(user.user.id, user.sessionId, otp(setup.manualKey), 'confirm');
    const current = await auth.authenticate(enrolled.token);
    await db.session.update({ where: { id: current.sessionId }, data: { stepUpVerifiedAt: new Date() } });
    const before = await db.mfaCredential.findUniqueOrThrow({ where: { userId: user.user.id } });
    const pending = await mfa.startReplacement(user.user.id, current.sessionId, 'replacement');
    const acceptedCodes = new Set([-1,0,1].map(shift=>otp(pending.manualKey,shift)));
    let wrong = 0; while(acceptedCodes.has(wrong.toString().padStart(6,'0'))) wrong++;
    for (let i=0; i<3; i++) await expect(mfa.confirmReplacement(user.user.id, current.sessionId, wrong.toString().padStart(6,'0'), `guess-${i}`)).rejects.toMatchObject({ code: 'MFA_CODE_INVALID' });
    await expect(new MfaService(db,b,config).confirmReplacement(user.user.id,current.sessionId,otp(pending.manualKey),'new-network')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect((await db.mfaCredential.findUniqueOrThrow({ where: { userId: user.user.id } })).encryptedSecret).toBe(before.encryptedSecret);
    expect(await db.securityAuditEvent.count({ where: { userId:user.user.id, type:'MFA_FAILED' } })).toBe(3);
    await expect(auth.authenticate(enrolled.token)).resolves.toMatchObject({ assurance: 'MFA_VERIFIED' });
    const login=await auth.login({email:user.user.email,password:'disposable integration password'},'recovery-login','vitest');
    let recovered: Awaited<ReturnType<MfaService['verify']>> | undefined;
    await expect.poll(async()=>{try{recovered=await mfa.verify(user.user.id,login.sessionId,{code:otp(setup.manualKey)},'recovered-network');return true;}catch{return false;}},{timeout:33000,intervals:[100,250,500]}).toBe(true);
    await expect(auth.authenticate(recovered!.token)).resolves.toMatchObject({assurance:'MFA_VERIFIED'});
  });
});
