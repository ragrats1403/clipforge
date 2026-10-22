import { createPrismaClient } from '../src/index.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');
const prisma = createPrismaClient(databaseUrl);

const users = [
  { externalId: 'dev-user-a', displayName: 'Dev User A', workspace: 'Workspace A', role: 'OWNER' as const },
  { externalId: 'dev-user-b', displayName: 'Dev User B', workspace: 'Workspace B', role: 'OWNER' as const }
];
for (const entry of users) {
  await prisma.user.upsert({
    where: { externalId: entry.externalId },
    update: {},
    create: { externalId: entry.externalId, displayName: entry.displayName, memberships: { create: { role: entry.role, workspace: { create: { name: entry.workspace } } } } }
  });
}
await prisma.$disconnect();
