import { describe, expect, it, vi } from "vitest";
import { ProjectsService } from "../../apps/api/src/projects.service.js";

const principal = { externalUserId: "owner", workspaceId: "workspace" };

function createService(options: {
  status?: string;
  shared?: boolean;
  failFirstDelete?: boolean;
  missingAsset?: boolean;
  activeJob?: boolean;
} = {}) {
  const state: { deletionStartedAt: Date | null; archivedAt: Date | null; assetStatus: string } = {
    deletionStartedAt: null,
    archivedAt: null,
    assetStatus: "READY"
  };
  const projectFindFirst = vi.fn(async (query: { where?: { id?: unknown } }) => {
    if (query.where?.id === "project")
      return {
        id: "project",
        workspaceId: "workspace",
        sourceVideoAssetId: "asset",
        status: options.status ?? "FAILED",
        archivedAt: state.archivedAt,
        mediaDeletionStartedAt: state.deletionStartedAt,
        workflowRuns: [],
        mediaImports: []
      };
    return options.shared ? { id: "other-project" } : null;
  });
  const projectUpdateMany = vi.fn(async (query: { data: { mediaDeletionStartedAt?: Date | null; archivedAt?: Date } }) => {
    if (query.data.mediaDeletionStartedAt !== undefined)
      state.deletionStartedAt = query.data.mediaDeletionStartedAt;
    if (query.data.archivedAt) state.archivedAt = query.data.archivedAt;
    return { count: 1 };
  });
  let deleteAttempts = 0;
  const deleteObject = vi.fn(async () => {
    deleteAttempts += 1;
    if (options.failFirstDelete && deleteAttempts === 1) throw new Error("storage unavailable");
  });
  const db = {
    workspaceMember: {
      findFirst: vi.fn().mockResolvedValue({ role: "OWNER", userId: "owner" })
    },
    project: { findFirst: projectFindFirst, updateMany: projectUpdateMany },
    projectWorkflowRun: { findFirst: vi.fn().mockResolvedValue(null) },
    mediaImport: { findFirst: vi.fn().mockResolvedValue(null) },
    videoAsset: {
      findMany: vi.fn(async () => options.missingAsset ? [] : [{ id: "asset", status: state.assetStatus, storageKey: "source-key" }]),
      updateMany: vi.fn(async () => { state.assetStatus = "DELETED"; return { count: 1 }; })
    },
    processingJob: {
      findMany: vi.fn().mockResolvedValue([{ id: "job", status: options.activeJob ? "RUNNING" : "SUCCEEDED" }])
    },
    artifact: {
      findMany: vi.fn().mockResolvedValue([
        { storageKey: "clip-key" },
        { storageKey: "caption-key" }
      ])
    },
    captionSet: {
      findMany: vi.fn().mockResolvedValue([{ storageKey: "caption-key" }])
    }
  };
  const service = new ProjectsService(
    db as never,
    {} as never,
    { deleteObject } as never,
    {} as never,
    {} as never
  );
  return { service, db, deleteObject, state };
}

describe("project media deletion", () => {
  it("deletes only deduplicated source and database-owned output keys, then archives", async () => {
    const { service, deleteObject, db, state } = createService();

    await expect(service.deleteProjectAndMedia(principal, "project")).resolves.toEqual({
      projectId: "project",
      archived: true,
      mediaDeleted: true,
      deletedObjectCount: 3
    });

    expect(deleteObject.mock.calls.map(([key]) => key)).toEqual([
      "source-key",
      "clip-key",
      "caption-key"
    ]);
    expect(db.videoAsset.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { status: "DELETED" }
    }));
    expect(state.archivedAt).toBeInstanceOf(Date);
  });

  it("refuses active work before claiming deletion or touching storage", async () => {
    const { service, db, deleteObject } = createService({ status: "PROCESSING" });

    await expect(service.deleteProjectAndMedia(principal, "project")).rejects.toMatchObject({
      code: "PROJECT_HAS_ACTIVE_WORKFLOW"
    });
    expect(db.project.updateMany).not.toHaveBeenCalled();
    expect(deleteObject).not.toHaveBeenCalled();
  });

  it("preserves media when its source asset is shared by another project", async () => {
    const { service, db, deleteObject } = createService({ shared: true });

    await expect(service.deleteProjectAndMedia(principal, "project")).rejects.toMatchObject({
      code: "PROJECT_MEDIA_SHARED"
    });
    expect(db.project.updateMany).not.toHaveBeenCalled();
    expect(deleteObject).not.toHaveBeenCalled();
  });

  it("fails closed when an asset in the project inventory cannot be verified", async () => {
    const { service, deleteObject, state } = createService({ missingAsset: true });

    await expect(service.deleteProjectAndMedia(principal, "project")).rejects.toMatchObject({
      code: "PROJECT_MEDIA_OWNERSHIP_UNVERIFIED"
    });
    expect(deleteObject).not.toHaveBeenCalled();
    expect(state.deletionStartedAt).toBeNull();
  });

  it("rejects queued or running media jobs", async () => {
    const { service, deleteObject, state } = createService({ activeJob: true });

    await expect(service.deleteProjectAndMedia(principal, "project")).rejects.toMatchObject({
      code: "PROJECT_HAS_ACTIVE_WORKFLOW"
    });
    expect(deleteObject).not.toHaveBeenCalled();
    expect(state.deletionStartedAt).toBeNull();
  });

  it("can resume after a partial storage failure without losing the project retry path", async () => {
    const { service, deleteObject, state } = createService({ failFirstDelete: true });

    await expect(service.deleteProjectAndMedia(principal, "project")).rejects.toMatchObject({
      code: "PROJECT_MEDIA_DELETE_INCOMPLETE"
    });
    expect(state.deletionStartedAt).toBeInstanceOf(Date);
    expect(state.archivedAt).toBeNull();

    await expect(service.deleteProjectAndMedia(principal, "project")).resolves.toMatchObject({
      mediaDeleted: true,
      archived: true
    });
    expect(deleteObject).toHaveBeenCalledTimes(4);
  });
});
