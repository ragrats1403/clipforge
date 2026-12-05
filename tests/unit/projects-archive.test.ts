import { describe, expect, it, vi } from "vitest";
import { ProjectsService } from "../../apps/api/src/projects.service.js";

const principal = { externalUserId: "owner", workspaceId: "workspace" };

function createService(updateCount: number) {
  const updateMany = vi.fn().mockResolvedValue({ count: updateCount });
  const findFirst = vi.fn().mockResolvedValue({ id: "project", archivedAt: null });
  const deleteObject = vi.fn();
  const db = {
    workspaceMember: {
      findFirst: vi.fn().mockResolvedValue({ role: "OWNER", userId: "owner" })
    },
    project: { updateMany, findFirst }
  };
  const service = new ProjectsService(
    db as never,
    {} as never,
    { deleteObject } as never,
    {} as never,
    {} as never
  );
  return { service, db, deleteObject };
}

describe("project archive", () => {
  it("hides a terminal project without deleting its uploaded media", async () => {
    const { service, db, deleteObject } = createService(1);

    await expect(service.archive(principal, "project")).resolves.toEqual({
      projectId: "project",
      archived: true
    });

    expect(db.project.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "project",
          workspaceId: "workspace",
          archivedAt: null
        }),
        data: { archivedAt: expect.any(Date) }
      })
    );
    expect(deleteObject).not.toHaveBeenCalled();
  });

  it("does not archive while the project has active work", async () => {
    const { service, db, deleteObject } = createService(0);

    await expect(service.archive(principal, "project")).rejects.toMatchObject({
      code: "PROJECT_HAS_ACTIVE_WORKFLOW"
    });
    expect(db.project.findFirst).toHaveBeenCalled();
    expect(deleteObject).not.toHaveBeenCalled();
  });
});
