import { useState, type FormEvent } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { api } from "../api/client";
import type { Project } from "../types/api";

type Props = {
  projects: Project[];
  selectedProjectId: number | null;
  onSelectProject: (id: number) => void;
  onProjectCreated: (project: Project) => void;
  loadingProjects: boolean;
  apiBase: string;
  backendStatus: "unknown" | "ok" | "down";
};

const navItems = [
  { to: "/", label: "Overview", end: true },
  { to: "/graph", label: "4D Knowledge Space" },
  { to: "/timeline", label: "Timeline & Search" },
  { to: "/diagnosis", label: "Error Diagnosis" },
  { to: "/memory", label: "Fixes & Sessions" },
  { to: "/repositories", label: "Repositories" },
];

function titleForPath(pathname: string): { title: string; sub: string } {
  if (pathname.startsWith("/graph")) return { title: "4D Knowledge Space", sub: "Interactive layered view of project sessions, fixes, files, and errors over time." };
  if (pathname.startsWith("/timeline")) return { title: "Timeline & Search", sub: "Chronological development history and full-text memory search." };
  if (pathname.startsWith("/diagnosis")) return { title: "Error Diagnosis", sub: "Analyze errors and inspect root-cause evidence and suggested fixes." };
  if (pathname.startsWith("/memory")) return { title: "Fixes & Sessions", sub: "Manage suggested fixes, log coding sessions, and record project decisions." };
  if (pathname.startsWith("/repositories")) return { title: "Repositories", sub: "Connected local Git repositories and scan snapshots." };
  return { title: "Overview", sub: "Project memory, recent errors, repository state, and activity." };
}

export function Layout({ projects, selectedProjectId, onSelectProject, onProjectCreated, loadingProjects, apiBase, backendStatus }: Props) {
  const location = useLocation();
  const { title, sub } = titleForPath(location.pathname);
  const selected = projects.find((p) => p.id === selectedProjectId) || null;
  const apiBadge = backendStatus === "ok" ? { cls: "badge ok", text: "API connected" } : backendStatus === "down" ? { cls: "badge err", text: "API unreachable" } : { cls: "badge", text: "API status unknown" };
  const search = location.search;

  const [showNewProject, setShowNewProject] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newRoot, setNewRoot] = useState("");
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    setCreateErr(null);
    try {
      const created = await api.createProject({
        name: newName.trim(),
        description: newDesc.trim() || undefined,
        root_path: newRoot.trim() || undefined,
      });
      onProjectCreated(created);
      setNewName("");
      setNewDesc("");
      setNewRoot("");
      setShowNewProject(false);
    } catch (err) {
      setCreateErr(err instanceof Error ? err.message : "Failed to create project.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true" />
          <div>
            <div className="brand-name">PulsePilot</div>
            <span className="brand-sub">PROJECT MEMORY / DIAGNOSTICS</span>
          </div>
        </div>

        <nav className="nav" aria-label="Primary">
          <div className="nav-section">Workspace</div>
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={{ pathname: item.to, search }}
              end={item.end}
              className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
            >
              <span className="nav-dot" aria-hidden="true" />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div style={{ marginBottom: 6 }}>Backend</div>
          <code>{apiBase}</code>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="topbar-left">
            <div>
              <h1 className="page-title">{title}</h1>
              <p className="page-sub">{sub}</p>
            </div>
          </div>
          <div className="topbar-right">
            <span className={apiBadge.cls}>{apiBadge.text}</span>
            <div className="project-select-wrap">
              <label htmlFor="project-select">Project</label>
              <select
                id="project-select"
                className="select"
                value={selectedProjectId ?? ""}
                onChange={(e) => onSelectProject(Number(e.target.value))}
                disabled={loadingProjects || projects.length === 0}
              >
                {projects.length === 0 ? (
                  <option value="">{loadingProjects ? "Loading projects..." : "No projects found"}</option>
                ) : (
                  projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (#{p.id})
                    </option>
                  ))
                )}
              </select>
            </div>
            {selected?.root_path ? <span className="badge info mono" title={selected.root_path}>root configured</span> : <span className="badge">no root path</span>}
            <button type="button" className="btn primary" onClick={() => setShowNewProject(true)}>+ New Project</button>
          </div>
        </header>

        <main className="content">
          <Outlet />
        </main>
      </div>

      {showNewProject ? (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="new-project-title">
          <div className="modal-card">
            <div className="panel-header">
              <div>
                <h2 id="new-project-title" className="panel-title">Create New Project</h2>
                <p className="card-sub">Track a codebase, repositories, errors, and 4D project memory.</p>
              </div>
              <button type="button" className="btn" onClick={() => setShowNewProject(false)}>Close</button>
            </div>
            <div className="panel-body">
              {createErr ? <div className="state-box err" style={{ marginBottom: 12 }}>{createErr}</div> : null}
              <form className="form" onSubmit={handleCreate}>
                <div className="form-field">
                  <label htmlFor="modal-proj-name">Project Name *</label>
                  <input id="modal-proj-name" className="input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g., AI SaaS Dashboard" required />
                </div>
                <div className="form-field">
                  <label htmlFor="modal-proj-desc">Description</label>
                  <input id="modal-proj-desc" className="input" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} placeholder="What are you building?" />
                </div>
                <div className="form-field">
                  <label htmlFor="modal-proj-root">Local Folder Path (optional)</label>
                  <input id="modal-proj-root" className="input mono" value={newRoot} onChange={(e) => setNewRoot(e.target.value)} placeholder="C:\path\to\project" />
                </div>
                <div className="btn-row" style={{ justifyContent: "flex-end", marginTop: 4 }}>
                  <button type="button" className="btn" onClick={() => setShowNewProject(false)}>Cancel</button>
                  <button type="submit" className="btn primary" disabled={creating || !newName.trim()}>
                    {creating ? "Creating..." : "Create Project"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
