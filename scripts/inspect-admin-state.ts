import 'dotenv/config';
import {createPrismaClient} from '@clip/database';
import {verifyPassword} from '../apps/api/src/password.js';

const required=(name:string)=>{const value=process.env[name];if(!value)throw new Error(`${name} is required`);return value};
const email=required('CLIPFORGE_ADMIN_EMAIL').trim().toLowerCase();
async function main(){const db=createPrismaClient(required('DATABASE_URL'));try{
 const user=await db.user.findUnique({where:{normalizedEmail:email},include:{memberships:{where:{role:'OWNER'},orderBy:{createdAt:'asc'},take:1}}});
 if(!user)throw new Error('Exact canonical user was not found');
 const workspaceId=user.memberships[0]?.workspaceId??null;
 const [policy,creditGrantCount,lastRevocation]=await Promise.all([
  workspaceId?db.workspaceQuotaPolicy.findUnique({where:{workspaceId}}):null,
  workspaceId?db.creditGrant.count({where:{workspaceId}}):0,
  db.securityAuditEvent.findFirst({where:{userId:user.id,type:'SESSION_REVOKED'},orderBy:{createdAt:'desc'}})
 ]);
 const suppliedPassword=process.env.CLIPFORGE_ADMIN_PASSWORD,passwordMatches=Boolean(suppliedPassword&&user.passwordHash&&await verifyPassword(user.passwordHash,suppliedPassword));
 console.log(JSON.stringify({userId:user.id,workspaceId,isSystemAdmin:user.isSystemAdmin,passwordMatches,policyVersion:policy?.policyVersion??null,creditGrantCount,latestRevocationMetadata:lastRevocation?.metadata??null}));
}finally{await db.$disconnect()}}
void main().catch(error=>{console.error(error instanceof Error?error.message:'Administrator inspection failed');process.exitCode=1});
