import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Redis } from 'ioredis';
import { enforceAuthLimit } from '../../apps/api/src/auth-rate-limit.js';

const config = { DATABASE_URL: 'postgresql://localhost/clip_integration_limit_unit' };
const policy = { kind: 'login', account: 'private@example.test', ip: '192.0.2.5', attempts: 5, windowSeconds: 60 };
afterEach(() => vi.useRealTimers());
describe('shared authentication limiter failure boundary', () => {
  it('uses independent hashed account/network/global keys and an atomic cooldown', async () => {
    const evalMock = vi.fn().mockResolvedValue(1);
    await enforceAuthLimit({ eval: evalMock } as unknown as Redis, config, { ...policy, cooldownSeconds: 30 });
    const args = evalMock.mock.calls[0]!;
    expect(args[1]).toBe(4);
    expect(args[0]).toContain("redis.call('PEXPIRE'");
    expect(args[0]).not.toContain('TIME');
    expect(args.slice(2, 6).map((key: string) => key.split(':').at(-2))).toContain('account');
    expect(JSON.stringify(args)).not.toContain(policy.account);
    expect(JSON.stringify(args)).not.toContain(policy.ip);
  });
  it('returns the same bounded response without identifying the account', async () => {
    for (const account of ['present@example.test', 'absent@example.test'])
      await expect(enforceAuthLimit({ eval: vi.fn().mockResolvedValue(0) } as unknown as Redis, config, { ...policy, account }))
        .rejects.toMatchObject({ code: 'RATE_LIMITED', status: 429, message: 'Too many authentication attempts; try again later' });
  });
  it.each([undefined, null, 2, '1'])( 'fails closed for invalid backend response %s', async result => {
    await expect(enforceAuthLimit({ eval: vi.fn().mockResolvedValue(result) } as unknown as Redis, config, policy))
      .rejects.toMatchObject({ code: 'AUTH_RATE_LIMIT_UNAVAILABLE', status: 503 });
  });
  it('fails closed without leaking backend connection details', async () => {
    await expect(enforceAuthLimit({ eval: vi.fn().mockRejectedValue(new Error('redis://private:secret@host')) } as unknown as Redis, config, policy))
      .rejects.toMatchObject({ code: 'AUTH_RATE_LIMIT_UNAVAILABLE', message: 'Authentication is temporarily unavailable', status: 503 });
    await expect(enforceAuthLimit({} as Redis, config, policy)).rejects.toMatchObject({ status: 503 });
  });
  it('bounds an unavailable backend and observes late rejection', async () => {
    vi.useFakeTimers();
    let reject!: (error: Error) => void;
    const pending = enforceAuthLimit({ eval: () => new Promise((_, fail) => { reject = fail; }) } as unknown as Redis, config, policy);
    const result = pending.catch(error => error);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await result).toMatchObject({ code: 'AUTH_RATE_LIMIT_UNAVAILABLE', status: 503 });
    reject(new Error('late disconnect'));
    await Promise.resolve();
  });
});
