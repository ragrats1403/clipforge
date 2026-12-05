import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { PrismaClient } from "@clip/database";

export type MfaKeyRing = {
  activeVersion: string;
  activeKey: string;
  decryptionKeys: Map<string, string>;
};
export type RotationOptions = { execute: boolean; limit?: number };
function key(value: string) {
  const decoded = Buffer.from(value, "base64");
  if (decoded.length !== 32)
    throw new Error("MFA encryption key must decode to 32 bytes");
  return decoded;
}
function decrypt(value: string, encodedKey: string) {
  const raw = Buffer.from(value, "base64");
  if (raw.length < 29) throw new Error("Encrypted MFA payload is invalid");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key(encodedKey),
    raw.subarray(0, 12)
  );
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
}
function encrypt(value: Buffer, encodedKey: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(encodedKey), iv),
    body = Buffer.concat([cipher.update(value), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

export async function rotateMfaKeys(
  db: PrismaClient,
  ring: MfaKeyRing,
  options: RotationOptions
) {
  key(ring.activeKey);
  const rows = await db.mfaCredential.findMany({
    where: {
      OR: [
        { keyVersion: { not: ring.activeVersion } },
        { pendingKeyVersion: { not: null, notIn: [ring.activeVersion] } }
      ]
    },
    orderBy: { id: "asc" },
    ...(options.limit ? { take: options.limit } : {})
  });
  let migratedRecords = 0,
    migratedActiveSecrets = 0,
    migratedPendingSecrets = 0;
  for (const row of rows) {
    const activeNeedsRotation = row.keyVersion !== ring.activeVersion,
      pendingNeedsRotation = Boolean(
        row.pendingEncryptedSecret &&
        row.pendingKeyVersion &&
        row.pendingKeyVersion !== ring.activeVersion
      ),
      activeOldKey = activeNeedsRotation
        ? ring.decryptionKeys.get(row.keyVersion)
        : undefined,
      pendingOldKey = pendingNeedsRotation
        ? ring.decryptionKeys.get(row.pendingKeyVersion!)
        : undefined;
    if (activeNeedsRotation && !activeOldKey)
      throw new Error(
        `Missing configured decryption key version ${row.keyVersion}`
      );
    if (pendingNeedsRotation && !pendingOldKey)
      throw new Error(
        `Missing configured decryption key version ${row.pendingKeyVersion}`
      );
    if (!options.execute) continue;
    const activePlaintext = activeNeedsRotation
        ? decrypt(row.encryptedSecret, activeOldKey!)
        : null,
      pendingPlaintext = pendingNeedsRotation
        ? decrypt(row.pendingEncryptedSecret!, pendingOldKey!)
        : null;
    try {
      const changed = await db.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id=${row.userId} FOR UPDATE`;
        return tx.mfaCredential.updateMany({
          where: {
            id: row.id,
            keyVersion: row.keyVersion,
            encryptedSecret: row.encryptedSecret,
            pendingKeyVersion: row.pendingKeyVersion,
            pendingEncryptedSecret: row.pendingEncryptedSecret
          },
          data: {
            ...(activePlaintext
              ? {
                  encryptedSecret: encrypt(activePlaintext, ring.activeKey),
                  keyVersion: ring.activeVersion
                }
              : {}),
            ...(pendingPlaintext
              ? {
                  pendingEncryptedSecret: encrypt(
                    pendingPlaintext,
                    ring.activeKey
                  ),
                  pendingKeyVersion: ring.activeVersion
                }
              : {})
          }
        });
      });
      if (changed.count) {
        migratedRecords++;
        if (activePlaintext) migratedActiveSecrets++;
        if (pendingPlaintext) migratedPendingSecrets++;
      }
    } finally {
      activePlaintext?.fill(0);
      pendingPlaintext?.fill(0);
    }
  }
  const [remainingActive, remainingPending] = await Promise.all([
    db.mfaCredential.count({
      where: { keyVersion: { not: ring.activeVersion } }
    }),
    db.mfaCredential.count({
      where: { pendingKeyVersion: { not: null, notIn: [ring.activeVersion] } }
    })
  ]);
  return {
    mode: options.execute ? "execute" : "dry-run",
    activeVersion: ring.activeVersion,
    candidates: rows.length,
    migratedRecords,
    migratedActiveSecrets,
    migratedPendingSecrets,
    remainingActive,
    remainingPending,
    remaining: remainingActive + remainingPending,
    oldKeyRetirementSafe: remainingActive + remainingPending === 0
  };
}
