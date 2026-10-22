import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import pg from 'pg';
import { expect, it } from 'vitest';

function invoke(databaseUrl: string) {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['scripts/run-integration.mjs'], {
      env: { ...process.env, INTEGRATION_DATABASE_URL: databaseUrl }, windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', value => { output += value; });
    child.stderr.on('data', value => { output += value; });
    child.on('error', reject); child.on('exit', code => resolve({ code, output }));
  });
}

it('refuses a canonical target before connecting, without printing credentials', async () => {
  const result = await invoke('postgresql://nonexistent:never-print-this@invalid.invalid/clip_platform');
  expect(result.code).not.toBe(0);
  expect(result.output).toContain('non-disposable');
  expect(result.output).not.toContain('never-print-this');
});

it('refuses an existing disposable database without migrating or cleaning its sentinel', async () => {
  const url = new URL(process.env.INTEGRATION_DATABASE_URL!);
  const name = `clip_integration_guard_${randomBytes(5).toString('hex')}`;
  const adminUrl = new URL(url); adminUrl.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  let created = false;
  try {
    await admin.query(`CREATE DATABASE "${name}"`); created = true;
    url.pathname = `/${name}`;
    const fixture = new pg.Client({ connectionString: url.toString() });
    await fixture.connect();
    try {
      await fixture.query('CREATE TABLE sentinel (value integer); INSERT INTO sentinel VALUES (42)');
      const result = await invoke(url.toString());
      expect(result.code).not.toBe(0);
      expect(result.output).toContain('42P04');
      expect(result.output).not.toContain('prisma migrate');
      expect((await fixture.query('SELECT value FROM sentinel')).rows).toEqual([{ value: 42 }]);
    } finally { await fixture.end(); }
  } finally {
    if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    await admin.end();
  }
});
