import { mkdir,writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createPrismaClient } from '@clip/database';
async function main(){const databaseUrl=process.env.DATABASE_URL;if(!databaseUrl)throw new Error('DATABASE_URL is required');const db=createPrismaClient(databaseUrl),externalUserId=`e2e-user-${Date.now()}`;
  const user=await db.user.create({data:{externalId:externalUserId,displayName:'E2E Creator'}}),workspace=await db.workspace.create({data:{name:'E2E isolated workspace',members:{create:{userId:user.id,role:'OWNER'}}}});
  const target='tests/e2e/.generated/identity.json';await mkdir(dirname(target),{recursive:true});await writeFile(target,JSON.stringify({externalUserId,workspaceId:workspace.id}));await db.$disconnect();}
void main();
