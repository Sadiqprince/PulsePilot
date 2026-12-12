import { useEffect, useState, type FormEvent } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { api } from "../api/client";
import { extractFolderFiles, uploadAttachedProjectSource } from "../utils/projectUpload";
import type { Project } from "../types/api";

type Props = {
  projects: Project[];
  selectedProjectId: number | null;
  onSelectProject: (id: number) => void;
  onProjectCreated: (project: Project) => void;
  onProjectUpdated: (project: Project) => void;
  onProjectDeleted: (id: number) => void;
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

export function Layout({ projects, selectedProjectId, onSelectProject, onProjectCreated, onProjectUpdated, onProjectDeleted, loadingProjects, apiBase, backendStatus }: Props) {
  const location = useLocation();
  const { title, sub } = titleForPath(location.pathname);
  const selected = projects.find((p) => p.id === selectedProjectId) || null;
  const apiBadge = backendStatus === "ok" ? { cls: "badge ok", text: "Connected" } : backendStatus === "down" ? { cls: "badge err", text: "Offline" } : { cls: "badge", text: "Checking..." };
  const search = location.search;

  const [showNewProject, setShowNewProject] = useState(false);
  const [showEditProject, setShowEditProject] = useState(false);
  const [showDeleteProject, setShowDeleteProject] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteErr, setDeleteErr] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newRoot, setNewRoot] = useState("");
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [modalArchive, setModalArchive] = useState<File | null>(null);
  const [modalFolderFiles, setModalFolderFiles] = useState<Array<{ path: string; content: string }>>([]);
  const [modalAttachLabel, setModalAttachLabel] = useState<string | null>(null);

  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editRoot, setEditRoot] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editErr, setEditErr] = useState<string | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    localStorage.getItem("pulsepilot.theme") === "dark" ? "dark" : "light"
  );

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("pulsepilot.theme", theme);
  }, [theme]);

  const openEditModal = () => {
    if (!selected) return;
    setEditName(selected.name);
    setEditDesc(selected.description || "");
    setEditRoot(selected.root_path || "");
    setEditErr(null);
    setShowEditProject(true);
  };

  const handleUpdateProject = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected || !editName.trim()) return;
    setSavingEdit(true);
    setEditErr(null);
    try {
      const updated = await api.updateProject(selected.id, {
        name: editName.trim(),
        description: editDesc.trim() || null,
        root_path: editRoot.trim() || null,
      });
      onProjectUpdated(updated);
      setShowEditProject(false);
    } catch (err) {
      setEditErr(err instanceof Error ? err.message : "Failed to update project.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async () => {
    if (!selected) return;
    setDeleting(true);
    setDeleteErr(null);
    try {
      await api.deleteProject(selected.id);
      onProjectDeleted(selected.id);
      setShowDeleteProject(false);
    } catch (err) {
      setDeleteErr(err instanceof Error ? err.message : "Failed to delete project.");
    } finally {
      setDeleting(false);
    }
  };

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
      await uploadAttachedProjectSource(created.id, modalArchive, modalFolderFiles);
      onProjectCreated(created);
      setNewName("");
      setNewDesc("");
      setNewRoot("");
      setModalArchive(null);
      setModalFolderFiles([]);
      setModalAttachLabel(null);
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
          <img src="/favicon.svg" alt="" width={32} height={32} style={{ borderRadius: 8, flexShrink: 0 }} />
          <div>
            <div className="brand-name">PulsePilot</div>
            <span className="brand-sub">Project Memory</span>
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
            <button
              type="button"
              className="btn"
              onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
              title="Toggle Light / Dark theme"
            >
              {theme === "light" ? "Dark" : "Light"}
            </button>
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
            <button type="button" className="btn primary" onClick={() => setShowNewProject(true)}>+ New Project</button>
            {selected ? (
              <>
                <button type="button" className="btn" onClick={openEditModal}>Settings</button>
                <button type="button" className="btn" style={{ color: "var(--danger)", borderColor: "rgba(253,164,175,0.3)" }} onClick={() => { setDeleteErr(null); setShowDeleteProject(true); }}>
                  Delete
                </button>
              </>
            ) : null}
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
                <div className="form-field">
                  <label>Attach Project Zip or Folder (optional)</label>
                  <div className="btn-row">
                    <input
                      type="file"
                      accept=".zip,.log,.txt,.db,.sqlite,.sqlite3,.json"
                      style={{ display: "none" }}
                      id="modal-attach-zip"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        e.target.value = "";
                        setModalArchive(f);
                        setModalFolderFiles([]);
                        setModalAttachLabel(f ? f.name : null);
                      }}
                    />
                    <button type="button" className="btn" onClick={() => document.getElementById("modal-attach-zip")?.click()}>
                      Attach Zip / File
                    </button>
                    <input
                      type="file"
                      multiple
                      {...({ webkitdirectory: "" } as Record<string, string>)}
                      style={{ display: "none" }}
                      id="modal-attach-folder"
                      onChange={(e) => {
                        const list = e.target.files;
                        if (!list || list.length === 0) return;
                        void extractFolderFiles(list).then((files) => {
                          setModalFolderFiles(files);
                          setModalArchive(null);
                          setModalAttachLabel(`${files.length} file(s) ready from folder`);
                        });
                        e.target.value = "";
                      }}
                    />
                    <button type="button" className="btn" onClick={() => document.getElementById("modal-attach-folder")?.click()}>
                      Attach Folder
                    </button>
                    {modalAttachLabel ? <span className="badge info">{modalAttachLabel}</span> : null}
                  </div>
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
      {showEditProject && selected ? (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="edit-project-title">
          <div className="modal-card">
            <div className="panel-header">
              <div>
                <h2 id="edit-project-title" className="panel-title">Project Settings</h2>
                <p className="card-sub">Update project name, description, or local folder path.</p>
              </div>
              <button type="button" className="btn" onClick={() => setShowEditProject(false)}>Close</button>
            </div>
            <div className="panel-body">
              {editErr ? <div className="state-box err" style={{ marginBottom: 12 }}>{editErr}</div> : null}
              <form className="form" onSubmit={handleUpdateProject}>
                <div className="form-field">
                  <label htmlFor="edit-proj-name">Project Name *</label>
                  <input id="edit-proj-name" className="input" value={editName} onChange={(e) => setEditName(e.target.value)} required />
                </div>
                <div className="form-field">
                  <label htmlFor="edit-proj-desc">Description</label>
                  <input id="edit-proj-desc" className="input" value={editDesc} onChange={(e) => setEditDesc(e.target.value)} />
                </div>
                <div className="form-field">
                  <label htmlFor="edit-proj-root">Local Folder Path</label>
                  <input id="edit-proj-root" className="input mono" value={editRoot} onChange={(e) => setEditRoot(e.target.value)} placeholder="C:\path\to\project" />
                </div>
                <div className="btn-row" style={{ justifyContent: "flex-end", marginTop: 4 }}>
                  <button type="button" className="btn" onClick={() => setShowEditProject(false)}>Cancel</button>
                  <button type="submit" className="btn primary" disabled={savingEdit || !editName.trim()}>
                    {savingEdit ? "Saving..." : "Save Changes"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      ) : null}

      {showDeleteProject && selected ? (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="del-project-title">
          <div className="modal-card">
            <div className="panel-header">
              <div>
                <h2 id="del-project-title" className="panel-title">Delete Project</h2>
                <p className="card-sub">This permanently removes the project and its saved memory.</p>
              </div>
              <button type="button" className="btn" onClick={() => setShowDeleteProject(false)}>Close</button>
            </div>
            <div className="panel-body">
              {deleteErr ? <div className="state-box err" style={{ marginBottom: 12 }}>{deleteErr}</div> : null}
              <p style={{ margin: "0 0 16px", fontSize: 14, color: "var(--text)" }}>
                Are you sure you want to delete <strong>{selected.name}</strong> (#{selected.id})?
              </p>
              <div className="btn-row" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="btn" onClick={() => setShowDeleteProject(false)} disabled={deleting}>Cancel</button>
                <button type="button" className="btn" style={{ background: "rgba(253,164,175,0.16)", color: "var(--danger)", borderColor: "rgba(253,164,175,0.4)" }} onClick={() => void handleDelete()} disabled={deleting}>
                  {deleting ? "Deleting..." : "Delete Project"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
