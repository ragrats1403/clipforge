import { createHash } from "node:crypto";
import type { Redis } from "ioredis";
import type { AppConfig } from "@clip/config";
import { DomainError } from "@clip/shared";

// One script checks and consumes every dimension, including expiry. A rejected
// attempt never extends the window or consumes another dimension's allowance.
export const AUTH_LIMIT_SCRIPT = `
for i, key in ipairs(KEYS) do
  local count = tonumber(redis.call('GET', key) or '0')
  if count >= tonumber(ARGV[i * 2 - 1]) then
    if redis.call('PTTL', key) < 0 then redis.call('PEXPIRE', key, ARGV[i * 2]) end
    return 0
  end
end
for i, key in ipairs(KEYS) do
  redis.call('INCR', key)
  if redis.call('PTTL', key) < 0 then redis.call('PEXPIRE', key, ARGV[i * 2]) end
end
return 1`;

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export interface AuthLimitPolicy {
  kind: string;
  account: string;
  ip: string;
  attempts: number;
  windowSeconds: number;
  cooldownSeconds?: number;
}

export async function enforceAuthLimit(
  redis: Pick<Redis, "eval">,
  config: Pick<AppConfig, "DATABASE_URL">,
  policy: AuthLimitPolicy
): Promise<void> {
  const database = new URL(config.DATABASE_URL);
  // Shared by API instances; distinct disposable databases cannot poison peers.
  const prefix = `auth-abuse:{${digest(`${database.host}${database.pathname}`)}}:${policy.kind}`;
  const rules = [
    {
      key: `${prefix}:account:${digest(policy.account)}`,
      limit: policy.attempts,
      ms: policy.windowSeconds * 1000
    },
    {
      key: `${prefix}:ip:${digest(policy.ip)}`,
      limit: Math.max(20, policy.attempts * 5),
      ms: policy.windowSeconds * 1000
    },
    {
      key: `${prefix}:global`,
      limit: Math.max(500, policy.attempts * 100),
      ms: policy.windowSeconds * 1000
    },
    ...(policy.cooldownSeconds
      ? [
          {
            key: `${prefix}:cooldown:${digest(policy.account)}`,
            limit: 1,
            ms: policy.cooldownSeconds * 1000
          }
        ]
      : [])
  ];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let result: unknown;
  try {
    result = await Promise.race([
      redis.eval(
        AUTH_LIMIT_SCRIPT,
        rules.length,
        ...rules.map(rule => rule.key),
        ...rules.flatMap(rule => [rule.limit, rule.ms])
      ),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("rate backend deadline")),
          2000
        );
      })
    ]);
  } catch {
    throw new DomainError(
      "AUTH_RATE_LIMIT_UNAVAILABLE",
      "Authentication is temporarily unavailable",
      503
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (result === 0)
    throw new DomainError(
      "RATE_LIMITED",
      "Too many authentication attempts; try again later",
      429
    );
  if (result !== 1)
    throw new DomainError(
      "AUTH_RATE_LIMIT_UNAVAILABLE",
      "Authentication is temporarily unavailable",
      503
    );
}
