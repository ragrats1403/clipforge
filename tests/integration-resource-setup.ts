import {createHash,randomUUID} from 'node:crypto';
import pg from 'pg';
import {expect} from 'vitest';
import {assertDisposableDatabaseUrl} from '../scripts/assert-disposable-database.mjs';

const path=expect.getState().testPath?.replaceAll('\\','/');
if(path?.includes('/tests/integration/')){
 const templateUrl=process.env.INTEGRATION_TEMPLATE_DATABASE_URL;
 if(!templateUrl)throw new Error('Integration tests must use pnpm test:integration and its disposable database template');
 const template=assertDisposableDatabaseUrl(templateUrl);
 if(!/^clip_integration(?:_[a-z0-9_]+)?$/i.test(template))throw new Error('Integration template must be disposable');
 const url=new URL(templateUrl),suffix=createHash('sha256').update(`${path}:${randomUUID()}`).digest('hex').slice(0,12),name=`${template}_f_${suffix}`;
 if(name.length>63)throw new Error('Disposable integration database name is too long');
 url.pathname=`/${name}`;assertDisposableDatabaseUrl(url.toString());
 // The runner migrates this pristine template before launching Vitest. No test
 // connects to the template; every file owns its clone and all fixture cleanup.
 const adminUrl=new URL(templateUrl);adminUrl.pathname='/postgres';
 const admin=new pg.Client({connectionString:adminUrl.toString(),connectionTimeoutMillis:10000});
 try{await admin.connect();await admin.query(`CREATE DATABASE "${name}" TEMPLATE "${template}"`);}finally{await admin.end();}
 process.env.INTEGRATION_DATABASE_URL=url.toString();
 process.env.DATABASE_URL=url.toString();
}
