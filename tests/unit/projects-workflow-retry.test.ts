import { describe, expect, it, vi } from "vitest";
import { ProjectsService } from "../../apps/api/src/projects.service.js";

const failedRun = {
  id: "run",
  projectId: "project",
  workspaceId: "workspace",
  sourceVideoAssetId: "asset",
  transcriptId: "transcript",
  candidateSetId: "candidate-set",
  semanticRankingSetId: null,
  finalSelectionSetId: null,
  clipRenderSetId: null,
  targetOutputProfile: "ENHANCED",
  presentationProfile: "BOLD_HIGHLIGHT",
  clips: [],
  status: "FAILED",
  failureCode: "CANDIDATE_SET_NOT_ELIGIBLE"
};
const principal = { externalUserId: "owner", workspaceId: "workspace" };

describe("project workflow retry", () => {
  it("blocks a fresh run when demo providers would repeat the same failure", async () => {
    const db = {
      workspaceMember: {
        findFirst: vi.fn().mockResolvedValue({ role: "OWNER", userId: "owner" })
      },
      project: { findFirst: vi.fn().mockResolvedValue({ id: "project" }) },
      projectWorkflowRun: {
        findFirst: vi.fn().mockResolvedValue(failedRun),
        findUniqueOrThrow: vi.fn().mockResolvedValue(failedRun)
      },
      processingJob: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn()
    };
    const service = new ProjectsService(
      db as never,
      {
        TRANSCRIPTION_PROVIDER: "deterministic-test",
        SEMANTIC_PROVIDER: "deterministic-test"
      } as never,
      {} as never,
      { retry: vi.fn() } as never,
      {} as never
    );

    await expect(
      service.retry(principal, "project", "run")
    ).rejects.toMatchObject({
      code: "WORKFLOW_RETRY_REQUIRES_REAL_PROVIDERS",
      message: expect.stringContaining("Configure real Whisper")
    });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("creates one idempotent fresh run for the same source when real providers are configured", async () => {
    const nextRun = { ...failedRun, id: "fresh-run", status: "QUEUED", failureCode: null };
    const tx = {
      projectWorkflowRun: {
        findUnique: vi.fn().mockResolvedValue(null),
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn().mockResolvedValue(nextRun)
      },
      project: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) }
    };
    const db = {
      workspaceMember: {
        findFirst: vi.fn().mockResolvedValue({ role: "OWNER", userId: "owner" })
      },
      project: { findFirst: vi.fn().mockResolvedValue({ id: "project", sourceVideoAssetId: "asset" }) },
      projectWorkflowRun: {
        findFirst: vi.fn().mockImplementation(() =>
          Promise.resolve(tx.projectWorkflowRun.create.mock.calls.length ? nextRun : failedRun)
        ),
        findUniqueOrThrow: vi.fn().mockResolvedValue(failedRun)
      },
      videoAsset: {
        findFirst: vi.fn().mockResolvedValue({
          id: "asset",
          status: "READY",
          metadata: [{ durationMs: 120_000n }]
        })
      },
      processingJob: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn(async (callback: (value: typeof tx) => unknown) => callback(tx))
    };
    const usage = {
      lock: vi.fn(),
      policy: vi.fn().mockResolvedValue({ maxConcurrentWorkflows: null }),
      reserve: vi.fn()
    };
    const credits = { reserve: vi.fn() };
    const orchestrator = { reconcile: vi.fn().mockResolvedValue(undefined) };
    const service = new ProjectsService(
      db as never,
      {
        TRANSCRIPTION_PROVIDER: "whisper-http",
        SEMANTIC_PROVIDER: "openai-compatible",
        BILLING_ENABLED: false,
        USAGE_WORKFLOW_RESERVATION_TTL_SECONDS: 3600
      } as never,
      {} as never,
      { retry: vi.fn() } as never,
      orchestrator as never,
      usage as never,
      credits as never
    );

    await expect(service.retry(principal, "project", "run")).resolves.toMatchObject({
      id: "fresh-run",
      status: "QUEUED"
    });
    expect(tx.projectWorkflowRun.create).toHaveBeenCalledOnce();
    expect(tx.projectWorkflowRun.create.mock.calls[0]?.[0].data.configurationFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(usage.reserve).toHaveBeenCalledOnce();
    expect(credits.reserve).toHaveBeenCalledOnce();
    expect(orchestrator.reconcile).toHaveBeenCalledWith("fresh-run");
  });
});
