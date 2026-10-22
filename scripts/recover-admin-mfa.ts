import'dotenv/config';
import{recoverAdministratorMfa}from'../apps/api/src/admin-privileges.js';
import{createPrismaClient}from'@clip/database';
const required=(name:string)=>{const value=process.env[name];if(!value)throw new Error(`${name} is required`);return value};
async function main(){const email=required('CLIPFORGE_ADMIN_EMAIL').trim().toLowerCase();if(required('CLIPFORGE_ADMIN_RECOVERY_CONFIRM')!==`RESET-MFA:${email}`)throw new Error('Exact administrator recovery confirmation is required');const db=createPrismaClient(required('DATABASE_URL'));try{
 console.log(JSON.stringify(await recoverAdministratorMfa(db,email,required('CLIPFORGE_ADMIN_RECOVERY_CONFIRM'))));
}finally{await db.$disconnect()}}
void main().catch(error=>{console.error(error instanceof Error?error.message:'Administrator MFA recovery failed');process.exitCode=1});
