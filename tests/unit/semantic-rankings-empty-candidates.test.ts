import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "@clip/config";
import { SemanticRankingsService } from "../../apps/api/src/semantic-rankings.service.js";

const config = loadConfig({
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://test:test@localhost:5432/test",
  REDIS_URL: "redis://localhost:6379",
  S3_ENDPOINT: "http://localhost:9000",
  S3_REGION: "test",
  S3_BUCKET: "clip-test",
  S3_ACCESS_KEY_ID: "test",
  S3_SECRET_ACCESS_KEY: "test",
  WEB_ORIGIN: "http://localhost:3000"
});

describe("semantic ranking candidate eligibility", () => {
  it("reports a specific no-candidates outcome for a completed empty set", async () => {
    const db = {
      workspaceMember: {
        findFirst: vi.fn().mockResolvedValue({ role: "OWNER" })
      },
      candidateSet: {
        findFirst: vi.fn().mockResolvedValue({
          id: "candidate-set",
          workspaceId: "workspace",
          videoAssetId: "asset",
          transcriptId: "transcript",
          status: "READY",
          configurationFingerprint: "a".repeat(64),
          _count: { candidates: 0 }
        })
      }
    };
    const service = new SemanticRankingsService(db as never, config);

    await expect(
      service.create(
        { externalUserId: "owner", workspaceId: "workspace" },
        "candidate-set"
      )
    ).rejects.toMatchObject({
      code: "NO_CANDIDATES_FOUND",
      status: 422
    });
  });

  it("keeps incomplete candidate sets ineligible", async () => {
    const db = {
      workspaceMember: {
        findFirst: vi.fn().mockResolvedValue({ role: "OWNER" })
      },
      candidateSet: {
        findFirst: vi.fn().mockResolvedValue({
          id: "candidate-set",
          status: "BUILDING",
          _count: { candidates: 0 }
        })
      }
    };
    const service = new SemanticRankingsService(db as never, config);

    await expect(
      service.create(
        { externalUserId: "owner", workspaceId: "workspace" },
        "candidate-set"
      )
    ).rejects.toMatchObject({
      code: "CANDIDATE_SET_NOT_ELIGIBLE",
      status: 409
    });
  });
});
