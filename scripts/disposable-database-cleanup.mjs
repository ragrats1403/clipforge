import { assertDisposableDatabaseUrl } from './assert-disposable-database.mjs';

/** Cleanup every owned clone even if one DROP fails. Never widen ownership to
 * other test runs or canonical databases; report failure instead of masking it. */
export async function cleanupIntegrationDatabases(admin, template, report = () => {}) {
  if (!/^clip_integration_[a-z0-9_]+$/.test(template)) throw Error('UNSAFE_INTEGRATION_TEMPLATE');
  const { rows } = await admin.query('SELECT datname, pg_database_size(datname)::text AS bytes FROM pg_database WHERE datname=$1 OR starts_with(datname,$2)', [template, `${template}_f_`]);
  for (const { datname } of rows) {
    assertDisposableDatabaseUrl(`postgresql://localhost/${datname}`);
    if (datname !== template && (!datname.startsWith(template+'_f_') || !/^clip_integration_[a-z0-9_]+$/.test(datname)))
      throw Error('UNOWNED_INTEGRATION_DATABASE');
  }
  const sizes = rows.map(row => Number(row.bytes));
  report({ event:'integrationDatabaseCleanup', ownedDatabases:rows.length,
    totalDatabaseBytes:sizes.every(Number.isSafeInteger)?sizes.reduce((a,b)=>a+b,0):null });
  const failures=[];
  for (const { datname } of rows) {
    try { await admin.query(`DROP DATABASE "${datname}" WITH (FORCE)`); }
    catch (error) { failures.push({ database:datname, code:/^[A-Z0-9]{5}$/.test(error.code??'')?error.code:'UNKNOWN' }); }
  }
  if (failures.length) throw Object.assign(Error('DISPOSABLE_DATABASE_CLEANUP_FAILED'),{failures});
  return { deletedDatabases:rows.length };
}
