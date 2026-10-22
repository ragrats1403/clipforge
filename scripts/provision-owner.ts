import 'dotenv/config';
import { createPrismaClient } from '@clip/database';
import { provisionOwnerAccount } from '../apps/api/src/owner-provisioning.js';

const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

if (process.env.NODE_ENV === 'production' && process.env.CLIPFORGE_ALLOW_PRODUCTION_PROVISIONING !== 'true') {
  throw new Error('Owner provisioning is disabled in production unless CLIPFORGE_ALLOW_PRODUCTION_PROVISIONING=true');
}

const databaseUrl = required('DATABASE_URL');
const db = createPrismaClient(databaseUrl);
try {
  const result = await provisionOwnerAccount(db, {
    email: required('CLIPFORGE_OWNER_EMAIL'),
    password: required('CLIPFORGE_OWNER_PASSWORD'),
    displayName: required('CLIPFORGE_OWNER_DISPLAY_NAME')
  });
  console.log(JSON.stringify({
    status: 'ready',
    userId: result.userId,
    workspaceId: result.workspaceId,
    createdUser: result.createdUser,
    createdWorkspace: result.createdWorkspace,
    passwordChanged: result.passwordChanged
  }));
} finally {
  await db.$disconnect();
}
