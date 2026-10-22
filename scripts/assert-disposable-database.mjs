import { pathToFileURL } from 'node:url';

const DISPOSABLE_DATABASE = /^clip_(?:integration|e2e|disruption|restore_verify)(?:_[a-z0-9_]+)?$/i;

export function assertDisposableDatabaseUrl(databaseUrl) {
  if (!databaseUrl) {
    throw new Error('A disposable test DATABASE_URL is required.');
  }

  let parsed;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error('The test DATABASE_URL is invalid.');
  }

  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!DISPOSABLE_DATABASE.test(databaseName)) {
    throw new Error(
      `Refusing destructive test work against non-disposable database "${databaseName || '<missing>'}".`,
    );
  }

  return databaseName;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const databaseName = assertDisposableDatabaseUrl(process.env.TEST_DATABASE_URL);
    process.stdout.write(`${databaseName}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'Unsafe test database.'}\n`);
    process.exitCode = 1;
  }
}
