import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@clip/database";
import { hashPassword, verifyPassword } from "./password.js";

export const OWNER_QUOTA_POLICY_VERSION = "internal-owner-quota-v1";
export const OWNER_QUOTAS = {
  videoSecondsPerPeriod: 1_000_000_000n,
  workflowRunsPerPeriod: 10_000_000n,
  finalClipsPerPeriod: 100_000_000n,
  finalOutputSecondsPerPeriod: 1_000_000_000n,
  editRenderSecondsPerPeriod: 1_000_000_000n,
  storageBytes: 10_000_000_000_000n,
  maxConcurrentWorkflows: 32,
  maxSourceUploadBytes: 100_000_000_000n
} as const;

export type OwnerProvisioningInput = {
  email: string;
  password: string;
  displayName: string;
};

function validate(input: OwnerProvisioningInput) {
  const email = input.email.trim();
  const normalizedEmail = email.toLowerCase();
  const displayName = input.displayName.trim();
  if (
    email.length < 3 ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  )
    throw new Error("CLIPFORGE_OWNER_EMAIL is invalid");
  if (input.password.length < 10 || input.password.length > 256)
    throw new Error(
      "CLIPFORGE_OWNER_PASSWORD must contain 10 to 256 characters"
    );
  if (displayName.length < 1 || displayName.length > 100)
    throw new Error(
      "CLIPFORGE_OWNER_DISPLAY_NAME must contain 1 to 100 characters"
    );
  return { email, normalizedEmail, displayName, password: input.password };
}

export async function provisionOwnerAccount(
  db: PrismaClient,
  input: OwnerProvisioningInput
) {
  const value = validate(input);
  let user = await db.user.findUnique({
    where: { normalizedEmail: value.normalizedEmail }
  });
  const createdUser = !user;
  let passwordChanged = false;

  if (!user) {
    user = await db.user.create({
      data: {
        externalId: `local:${randomUUID()}`,
        email: value.email,
        normalizedEmail: value.normalizedEmail,
        displayName: value.displayName,
        passwordHash: await hashPassword(value.password),
        emailVerifiedAt: new Date()
      }
    });
    passwordChanged = true;
  } else {
    passwordChanged =
      !user.passwordHash ||
      !(await verifyPassword(user.passwordHash, value.password));
    user = await db.user.update({
      where: { id: user.id },
      data: {
        email: value.email,
        displayName: value.displayName,
        emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
        ...(passwordChanged
          ? { passwordHash: await hashPassword(value.password) }
          : {})
      }
    });
    if (passwordChanged)
      await db.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() }
      });
  }

  let membership = await db.workspaceMember.findFirst({
    where: { userId: user.id, role: "OWNER" },
    orderBy: { createdAt: "asc" }
  });
  const createdWorkspace = !membership;
  if (!membership) {
    const workspace = await db.workspace.create({
      data: { name: "Personal Workspace" }
    });
    membership = await db.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: user.id, role: "OWNER" }
    });
  }

  const quotaPolicy = await db.workspaceQuotaPolicy.upsert({
    where: { workspaceId: membership.workspaceId },
    create: {
      workspaceId: membership.workspaceId,
      policyVersion: OWNER_QUOTA_POLICY_VERSION,
      ...OWNER_QUOTAS
    },
    update: { policyVersion: OWNER_QUOTA_POLICY_VERSION, ...OWNER_QUOTAS }
  });

  return {
    userId: user.id,
    workspaceId: membership.workspaceId,
    quotaPolicyId: quotaPolicy.id,
    createdUser,
    createdWorkspace,
    passwordChanged
  };
}
