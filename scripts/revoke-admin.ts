import 'dotenv/config';
import {revokeAdministrator} from '../apps/api/src/admin-privileges.js';
import {createPrismaClient} from '@clip/database';

const required=(name:string)=>{const value=process.env[name];if(!value)throw new Error(`${name} is required`);return value};
const email=required('CLIPFORGE_ADMIN_EMAIL').trim().toLowerCase();
if(required('CLIPFORGE_ADMIN_REVOCATION_CONFIRM')!==`REVOKE-ADMIN:${email}`)throw new Error('Exact administrator revocation confirmation is required');
if(process.env.NODE_ENV==='production'&&process.env.CLIPFORGE_ALLOW_PRODUCTION_ADMIN_REVOCATION!=='true')throw new Error('Administrator revocation requires the explicit trusted production override');

async function main(){const db=createPrismaClient(required('DATABASE_URL'));try{
 console.log(JSON.stringify(await revokeAdministrator(db,email,required('CLIPFORGE_ADMIN_REVOCATION_CONFIRM'))));
}finally{await db.$disconnect()}}
void main().catch(error=>{console.error(error instanceof Error?error.message:'Administrator revocation failed');process.exitCode=1});
