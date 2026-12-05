"use client";
import Link from "next/link";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import {
  AppShell,
  Alert,
  EmptyState,
  PageHeader,
  Skeleton,
  StatusBadge
} from "./product-ui";
import { Icon } from "./icons";
import { Dialog } from "./dialog";
import {
  filterProjects,
  summarizeProjects
} from "../../lib/creator-presentation";
const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001",
  dev = process.env.NEXT_PUBLIC_AUTH_MODE === "dev";
type Project = {
  id: string;
  title: string;
  status: string;
  updatedAt?: string;
  workflowRuns: Array<{
    id: string;
    status: string;
    _count: { clips: number };
  }>;
};
type Membership = { role: string; workspace: { id: string; name: string } };
type Billing = {
  account: { currentPlan: string };
  credits: { availableUnits: string; exempt?: boolean };
};
export function ProjectsWorkspace({
  dashboard = false
}: {
  dashboard?: boolean;
}) {
  const [user, setUser] = useState("dev-user-a"),
    [workspace, setWorkspace] = useState(""),
    [workspaces, setWorkspaces] = useState<Membership[]>([]),
    [displayName, setDisplayName] = useState("Creator"),
    [workspaceName, setWorkspaceName] = useState(""),
    [title, setTitle] = useState(""),
    [projects, setProjects] = useState<Project[]>([]),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [loaded, setLoaded] = useState(false),
    [creating, setCreating] = useState(false),
    [saving, setSaving] = useState(false),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("ALL"),
    [billing, setBilling] = useState<Billing | null>(null),
    [internal, setInternal] = useState(false);

  const headers = useMemo(
    () => ({
      "content-type": "application/json",
      "x-workspace-id": workspace,
      ...(dev ? { "x-dev-user-id": user } : {})
    }),
    [user, workspace]
  );

  async function request(path: string, init: RequestInit = {}) {
    const response = await fetch(`${api}${path}`, {
      credentials: "include",
      ...init,
      headers: { ...headers, ...init.headers }
    });

    if (response.status === 401 && !dev) {
      location.assign("/login");
      throw new Error("Authentication required");
    }

    if (!response.ok)
      throw new Error(
        (await response.json().catch(() => null))?.message ??
          `Request failed (${response.status})`
      );

    return response.json();
  }

  useEffect(() => {
    if (dev) {
      const params = new URLSearchParams(location.search);

      setUser(params.get("user") ?? "dev-user-a");
      setWorkspace(params.get("workspace") ?? "");

      return;
    }

    const controller = new AbortController();

    void fetch(`${api}/auth/me`, {
      credentials: "include",
      signal: controller.signal
    })
      .then(async response => {
        if (!response.ok) {
          location.assign("/login");

          return;
        }

        const value = (await response.json()) as {
          user: { displayName: string };
          workspaces: Membership[];
        };

        setDisplayName(value.user.displayName);
        setWorkspaces(value.workspaces);

        const requested =
          new URLSearchParams(location.search).get("workspace") ??
          localStorage.getItem("clip-workspace");
        setWorkspace(
          value.workspaces.some(item => item.workspace.id === requested)
            ? requested!
            : (value.workspaces[0]?.workspace.id ?? "")
        );
      })
      .catch(e => {
        if (e.name !== "AbortError")
          setError("Unable to restore your session.");
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!workspace) return;

    let active = true;
    const controller = new AbortController();

    setLoading(true);
    setLoaded(false);
    setBilling(null);
    setInternal(false);

    void fetch(`${api}/projects`, {
      credentials: "include",
      headers,
      signal: controller.signal
    })
      .then(async response => {
        if (!response.ok)
          throw new Error(`Projects request failed (${response.status})`);

        const list = (await response.json()) as Project[];

        if (active) {
          setProjects(list);
          setLoaded(true);
        }

      })
      .catch(e => {
        if (active && e.name !== "AbortError") setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    if (dashboard)
      void fetch(`${api}/workspaces/${workspace}/usage`, {
        credentials: "include",
        headers,
        signal: controller.signal
      })
        .then(async response => {
          if (response.ok && active)
            setInternal(
              (await response.json()).policyVersion ===
                "internal-owner-quota-v1"
            );
        })
        .catch(() => {});

    if (dashboard)
      void fetch(`${api}/billing/summary`, {
        credentials: "include",
        headers,
        signal: controller.signal
      })
        .then(async response => {
          if (response.ok && active)
            setBilling((await response.json()) as Billing);
        })
        .catch(() => {});
    return () => {
      active = false;
      controller.abort();
    };
  }, [workspace, headers, dashboard]);

  async function create(event: FormEvent) {
    event.preventDefault();

    if (saving) return;

    setSaving(true);
    setError("");
    
    try {
      const project = (await request("/projects", {
        method: "POST",
        body: JSON.stringify({ title: title.trim() })
      })) as Project;
      location.assign(`/projects/${project.id}${suffix}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Project creation failed");
      setSaving(false);
    }
  }
  async function createWorkspace(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const created = (await request("/workspaces", {
        method: "POST",
        body: JSON.stringify({ name: workspaceName.trim() })
      })) as { id: string; name: string };
      setWorkspaces(items => [...items, { role: "OWNER", workspace: created }]);
      setWorkspaceName("");
      switchWorkspace(created.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Workspace creation failed");
    } finally {
      setSaving(false);
    }
  }
  function switchWorkspace(id: string) {
    localStorage.setItem("clip-workspace", id);
    setWorkspace(id);
    setProjects([]);
    setError("");
  }
  const suffix = `?workspace=${encodeURIComponent(workspace)}${dev ? `&user=${encodeURIComponent(user)}` : ""}`,
    summary = summarizeProjects(projects),
    activeCount = summary.active,
    clipCount = summary.clips,
    visible = filterProjects(projects, search, filter);
  return (
    <AppShell workspace={workspace} user={dev ? user : displayName} dev={dev}>
      <main className="workspace-main">
        <PageHeader
          eyebrow="Your creator studio"
          title={dashboard ? "Overview" : "Projects"}
          description={
            dashboard
              ? "Pick up where you left off, or find your next great clip."
              : "Your source videos, highlights and finished clips. All in one place."
          }
          actions={
            <button onClick={() => setCreating(true)}>
              <Icon name="plus" />
              New project
            </button>
          }
        />
        {error && <Alert>{error}</Alert>}
        {dev && (
          <details className="panel workspace-settings">
            <summary>Development workspace</summary>
            <label>
              User external ID
              <input value={user} onChange={e => setUser(e.target.value)} />
            </label>
            <label>
              Workspace ID
              <input
                value={workspace}
                onChange={e => setWorkspace(e.target.value)}
              />
            </label>
          </details>
        )}
        {!dev && workspaces.length > 0 && (
          <div className="workspace-toolbar">
            <label>
              Current workspace
              <select
                value={workspace}
                onChange={e => switchWorkspace(e.target.value)}
              >
                {workspaces.map(item => (
                  <option key={item.workspace.id} value={item.workspace.id}>
                    {item.workspace.name} · {item.role}
                  </option>
                ))}
              </select>
            </label>
            <details className="workspace-settings">
              <summary>Create workspace</summary>
              <form onSubmit={event => void createWorkspace(event)}>
                <label>
                  New workspace name
                  <input
                    value={workspaceName}
                    maxLength={100}
                    onChange={e => setWorkspaceName(e.target.value)}
                  />
                </label>
                <button
                  className="secondary"
                  disabled={saving || !workspaceName.trim()}
                >
                  Create workspace
                </button>
              </form>
            </details>
          </div>
        )}
        {dashboard && (
          <section className="overview-metrics" aria-label="Workspace overview">
            <div className="card">
              <span>Projects</span>
              <strong>{!loaded ? "—" : projects.length}</strong>
              <small>In this workspace</small>
            </div>
            <div className="card">
              <span>Generated clips</span>
              <strong>{!loaded ? "—" : clipCount}</strong>
              <small>From latest project runs</small>
            </div>
            <div className="card">
              <span>Active workflows</span>
              <strong>{!loaded ? "—" : activeCount}</strong>
              <small>From latest project runs</small>
            </div>
            <Link className="card" href={`/usage${suffix}`}>
              <span>
                {internal
                  ? "Internal workspace"
                  : (billing?.account.currentPlan ?? "Plan & credits")}
              </span>
              <strong>
                {internal
                  ? "Unlimited — Internal Admin"
                  : billing
                    ? `${(Number(billing.credits.availableUnits) / 1000).toLocaleString()} credits`
                    : "View usage"}
              </strong>
              <small>Balance and limits →</small>
            </Link>
          </section>
        )}
        <section aria-label="Project library">
          <div className="section-head">
            <div>
              <h2>{dashboard ? "Recent projects" : "Project library"}</h2>
              <p>
                {projects.length
                  ? `${projects.length} projects loaded`
                  : "Make something worth sharing"}
              </p>
            </div>
          </div>
          <div className="library-toolbar">
            <label>
              Search projects
              <input
                type="search"
                placeholder="Search by title…"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </label>
            <label>
              Project status
              <select value={filter} onChange={e => setFilter(e.target.value)}>
                <option value="ALL">All projects</option>
                <option value="ACTIVE">Processing</option>
                <option value="COMPLETED">Completed</option>
                <option value="FAILED">Needs attention</option>
              </select>
            </label>
          </div>
          {loading ? (
            <div className="project-grid" aria-busy="true">
              <div className="card">
                <Skeleton />
              </div>
              <div className="card">
                <Skeleton />
              </div>
            </div>
          ) : !loaded && error ? (
            <EmptyState
              icon="alert"
              title="Projects are unavailable"
              body="Your projects have not been removed. Try loading this workspace again."
              action={
                <button className="secondary" onClick={() => location.reload()}>
                  Retry loading projects
                </button>
              }
            />
          ) : !projects.length ? (
            <div className="panel">
              <EmptyState
                icon="video"
                title="Your next great clip starts here"
                body="Create a project, add a source video, and let AI help find its strongest moments."
                action={
                  <button onClick={() => setCreating(true)}>
                    <Icon name="plus" />
                    New project
                  </button>
                }
              />
            </div>
          ) : !visible.length ? (
            <EmptyState
              icon="projects"
              title="No matching projects"
              body="Try a different title or status."
              action={
                <button
                  className="secondary"
                  onClick={() => {
                    setSearch("");
                    setFilter("ALL");
                  }}
                >
                  Clear filters
                </button>
              }
            />
          ) : (
            <div className="project-grid">
              {(dashboard ? visible.slice(0, 6) : visible).map(project => {
                const run = project.workflowRuns[0];
                return (
                  <Link
                    className="card project-card"
                    href={`/projects/${project.id}${suffix}`}
                    key={project.id}
                  >
                    <div className="project-cover">
                      <Icon name="video" />
                      <span>Source project</span>
                    </div>
                    <div className="project-card-body">
                      <StatusBadge status={run?.status ?? project.status} />
                      <h3>{project.title}</h3>
                      <div className="project-meta">
                        <span>
                          {run
                            ? `${run._count.clips} generated clips`
                            : "Add your source video"}
                        </span>
                        <Icon name="chevron" />
                      </div>
                      {project.updatedAt && (
                        <small>
                          Updated{" "}
                          {new Date(project.updatedAt).toLocaleDateString()}
                        </small>
                      )}
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>
        {creating && (
          <Dialog
            title="Create a project"
            onClose={() => {
              if (!saving) setCreating(false);
            }}
          >
            <p className="page-description">
              Start with a title. Add a video and choose processing options
              next.
            </p>
            <form onSubmit={create}>
              <label>
                Project title
                <input
                  autoFocus
                  required
                  maxLength={200}
                  placeholder="e.g. A conversation worth clipping"
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                />
              </label>
              {error && <Alert>{error}</Alert>}
              <div className="actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={saving}
                  onClick={() => setCreating(false)}
                >
                  Cancel
                </button>
                <button disabled={saving || !workspace || !title.trim()}>
                  {saving ? "Creating…" : "Create Project"}
                </button>
              </div>
            </form>
          </Dialog>
        )}
      </main>
    </AppShell>
  );
}
