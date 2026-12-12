import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { extractFolderFiles, uploadAttachedProjectSource } from "../utils/projectUpload";
import { useAutoRefresh } from "../hooks/useAutoRefresh";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { LoadingState } from "../components/LoadingState";
import type {
  CodingSession,
  DecisionRecord,
  ErrorSummary,
  FeatureItem,
  FixRecord,
  GraphResponse,
  HistoryEvent,
  Project,
  Repository,
} from "../types/api";

type Props = {
  project: Project | null;
  loadingProjects: boolean;
  projectError: string | null;
  backendStatus: "unknown" | "ok" | "down";
  onRetryProjects: () => void;
  onProjectCreated: (project: Project) => void;
};

function fmtTime(value: string | null | undefined) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

function friendlyEventType(type: string) {
  const map: Record<string, string> = {
    diagnostic_report: "Error",
    fix: "Fix",
    file_change: "File",
    coding_session: "Session",
    git_scan: "Git Scan",
    agentplay_session: "Agent",
    feature: "Feature",
    decision: "Decision",
  };
  return map[type] || type.replace(/_/g, " ");
}

export function DashboardPage({
  project,
  loadingProjects,
  projectError,
  backendStatus,
  onRetryProjects,
  onProjectCreated,
}: Props) {
  const navigate = useNavigate();
  const [repos, setRepos] = useState<Repository[]>([]);
  const [sessions, setSessions] = useState<CodingSession[]>([]);
  const [errors, setErrors] = useState<ErrorSummary[]>([]);
  const [fixes, setFixes] = useState<FixRecord[]>([]);
  const [features, setFeatures] = useState<FeatureItem[]>([]);
  const [decisions, setDecisions] = useState<DecisionRecord[]>([]);
  const [events, setEvents] = useState<HistoryEvent[]>([]);
  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const { enabled: autoRefresh, setEnabled: setAutoRefresh, tick, refreshNow } = useAutoRefresh(15000, true);

  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newRootPath, setNewRootPath] = useState("");
  const [creatingProject, setCreatingProject] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [monitoring, setMonitoring] = useState(false);
  const [monitorMsg, setMonitorMsg] = useState<string | null>(null);
  const loadedProjectRef = useRef<number | null>(null);

  const projectId = project?.id ?? null;

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    const isInitial = loadedProjectRef.current !== projectId;
    (async () => {
      if (isInitial) setLoading(true);
      setError(null);
      try {
        const [r, s, e, fx, feat, dec, h, g] = await Promise.all([
          api.getRepositories(projectId),
          api.getSessions(projectId),
          api.getErrors(projectId),
          api.getFixes(projectId),
          api.getFeatures(projectId),
          api.getDecisions(projectId),
          api.getHistory(projectId),
          api.getGraph(projectId).catch(() => null),
        ]);
        if (cancelled) return;
        setRepos(r);
        setSessions(s);
        setErrors([...e].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()));
        setFixes(fx);
        setFeatures(feat);
        setDecisions(dec);
        setEvents(h.events || []);
        setGraph(g);
        loadedProjectRef.current = projectId;
        setLastUpdated(new Date().toISOString());
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load dashboard.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [projectId, refreshKey, tick]);

  const runMonitor = async () => {
    if (!projectId) return;
    setMonitoring(true);
    setMonitorMsg(null);
    setError(null);
    try {
      const res = await api.monitor(projectId);
      setMonitorMsg(res.message);
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Folder scan failed.");
    } finally {
      setMonitoring(false);
    }
  };

  const archiveInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingArchive, setPendingArchive] = useState<File | null>(null);
  const [pendingFolderFiles, setPendingFolderFiles] = useState<Array<{ path: string; content: string }>>([]);
  const [pendingLabel, setPendingLabel] = useState<string | null>(null);

  const handleArchiveUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!projectId || !file) return;
    setMonitoring(true);
    setMonitorMsg(null);
    setError(null);
    try {
      const res = await api.uploadProjectArchive(projectId, file);
      setMonitorMsg(res.message);
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Archive upload failed.");
    } finally {
      setMonitoring(false);
    }
  };

  const handleFolderUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!projectId || !fileList || fileList.length === 0) return;
    setMonitoring(true);
    setMonitorMsg(null);
    setError(null);
    try {
      const selected = await extractFolderFiles(fileList);
      e.target.value = "";
      if (selected.length === 0) {
        setMonitorMsg("No supported code or log files found in selected folder.");
        return;
      }
      const res = await api.uploadProjectFiles(projectId, selected);
      setMonitorMsg(res.message);
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Folder upload failed.");
    } finally {
      setMonitoring(false);
    }
  };

  const donutSegments = useMemo(() => {
    const fileNodes = (graph?.nodes || []).filter((n) =>
      ["file_change", "agentplay_file", "repository", "commit"].includes(n.type)
    ).length;
    const raw = [
      { label: "Features", count: features.length, color: "#4B49AC" },
      { label: "Decisions & Sessions", count: decisions.length + sessions.length, color: "#7DA0FA" },
      { label: "Fixes", count: fixes.length, color: "#7978E9" },
      { label: "Files & Commits", count: fileNodes, color: "#98BDFF" },
      { label: "Errors", count: errors.length, color: "#F3797E" },
    ];
    const total = raw.reduce((acc, item) => acc + item.count, 0);
    const radius = 70;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;
    const segments = raw
      .filter((item) => item.count > 0)
      .map((item) => {
        const pct = total > 0 ? item.count / total : 0;
        const dash = pct * circumference;
        const seg = { ...item, pct: Math.round(pct * 100), dash, offset, circumference, radius };
        offset += dash;
        return seg;
      });
    return { raw, total, segments, radius, circumference };
  }, [graph, features.length, decisions.length, sessions.length, fixes.length, errors.length]);

  const fixBars = useMemo(() => {
    const applied = fixes.filter((f) => f.status === "applied").length;
    const suggested = fixes.filter((f) => f.status === "suggested").length;
    const rejected = fixes.filter((f) => f.status === "rejected").length;
    const items = [
      { label: "Applied Fixes", count: applied, color: "#4B49AC" },
      { label: "Pending Fixes", count: suggested, color: "#7DA0FA" },
      { label: "Rejected Fixes", count: rejected, color: "#98BDFF" },
      { label: "Errors Found", count: errors.length, color: "#F3797E" },
    ];
    const max = Math.max(1, ...items.map((i) => i.count));
    return items.map((i) => ({ ...i, widthPct: Math.round((i.count / max) * 100) }));
  }, [fixes, errors.length]);

  if (loadingProjects) {
    return (
      <div className="panel">
        <div className="panel-body">
          <LoadingState label="Loading your projects..." />
        </div>
      </div>
    );
  }

  if (projectError) {
    return <ErrorState message={projectError} onRetry={onRetryProjects} />;
  }

  if (!project) {
    const handleCreateProject = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!newName.trim()) {
        setCreateError("Please enter a project name.");
        return;
      }
      setCreatingProject(true);
      setCreateError(null);
      try {
        const created = await api.createProject({
          name: newName.trim(),
          description: newDescription.trim() || null,
          root_path: newRootPath.trim() || null,
        });
        const up = await uploadAttachedProjectSource(created.id, pendingArchive, pendingFolderFiles);
        if (up) setMonitorMsg(up.message);
        setPendingArchive(null);
        setPendingFolderFiles([]);
        setPendingLabel(null);
        onProjectCreated(created);
      } catch (err) {
        setCreateError(err instanceof Error ? err.message : "Failed to create project.");
      } finally {
        setCreatingProject(false);
      }
    };

    return (
      <div className="panel" style={{ maxWidth: 640 }}>
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Create your first project</h2>
            <p className="card-sub">Start tracking your files, errors, fixes, and decisions in one place.</p>
          </div>
        </div>
        <div className="panel-body">
          {createError ? <div style={{ marginBottom: 14 }}><ErrorState message={createError} /></div> : null}
          <form onSubmit={handleCreateProject} className="form">
            <div className="form-field">
              <label htmlFor="first-project-name">Project Name *</label>
              <input id="first-project-name" className="input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. My App" required />
            </div>
            <div className="form-field">
              <label htmlFor="first-project-desc">Description</label>
              <input id="first-project-desc" className="input" value={newDescription} onChange={(e) => setNewDescription(e.target.value)} placeholder="Short summary of what you're building" />
            </div>
            <div className="form-field">
              <label htmlFor="first-project-root">Local Folder Path (optional)</label>
              <input id="first-project-root" className="input mono" value={newRootPath} onChange={(e) => setNewRootPath(e.target.value)} placeholder="C:\path\to\project" />
            </div>
            <div className="form-field">
              <label>Attach Project Zip or Folder (optional)</label>
              <div className="btn-row">
                <input
                  type="file"
                  accept=".zip,.log,.txt,.db,.sqlite,.sqlite3,.json"
                  style={{ display: "none" }}
                  id="first-attach-zip"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    e.target.value = "";
                    setPendingArchive(f);
                    setPendingFolderFiles([]);
                    setPendingLabel(f ? f.name : null);
                  }}
                />
                <button type="button" className="btn" onClick={() => document.getElementById("first-attach-zip")?.click()}>
                  Attach Zip / File
                </button>
                <input
                  type="file"
                  multiple
                  {...({ webkitdirectory: "" } as Record<string, string>)}
                  style={{ display: "none" }}
                  id="first-attach-folder"
                  onChange={(e) => {
                    const list = e.target.files;
                    if (!list || list.length === 0) return;
                    void extractFolderFiles(list).then((files) => {
                      setPendingFolderFiles(files);
                      setPendingArchive(null);
                      setPendingLabel(`${files.length} file(s) ready from folder`);
                    });
                    e.target.value = "";
                  }}
                />
                <button type="button" className="btn" onClick={() => document.getElementById("first-attach-folder")?.click()}>
                  Attach Folder
                </button>
                {pendingLabel ? <span className="badge info">{pendingLabel}</span> : null}
              </div>
            </div>
            <div className="btn-row">
              <button className="btn primary" type="submit" disabled={creatingProject}>
                {creatingProject ? "Creating..." : "Create Project"}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  const appliedFixesCount = fixes.filter((f) => f.status === "applied").length;
  const latestError = errors[0];
  const fileNodeCount = (graph?.nodes || []).filter((n) =>
    ["file_change", "agentplay_file", "commit"].includes(n.type)
  ).length;

  return (
    <>
      {backendStatus === "down" ? (
        <ErrorState message="Backend is offline. Start the API server and retry." onRetry={onRetryProjects} />
      ) : null}
      {error ? <ErrorState message={error} onRetry={() => setRefreshKey((k) => k + 1)} /> : null}

      {/* Clean Project Header */}
      <div className="panel">
        <div className="panel-body" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
          <div style={{ minWidth: 220 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: "var(--text)" }}>{project.name}</h2>
              <span className="badge ok">Active</span>
              {lastUpdated ? <span style={{ fontSize: 12, color: "var(--text-soft)" }}>Synced {new Date(lastUpdated).toLocaleTimeString()}</span> : null}
            </div>
            <p style={{ margin: "6px 0 0", fontSize: 13, color: "var(--text-muted)" }}>
              {project.description || "Track errors, fixes, files, and key decisions for this project."}
            </p>
            {project.root_path ? (
              <div className="mono" style={{ fontSize: 11, color: "var(--text-soft)", marginTop: 6 }}>{project.root_path}</div>
            ) : null}
          </div>

          <div className="btn-row">
            <button type="button" className="btn primary" onClick={() => navigate(`/graph?project=${project.id}`)}>
              Open 4D View
            </button>
            <button type="button" className="btn" onClick={() => navigate(`/memory?project=${project.id}`)}>
              Features & Fixes
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void runMonitor()}
              disabled={monitoring || !project.root_path}
              title={project.root_path ? "Scan project folder for logs and git changes" : "Set a local folder path first"}
            >
              {monitoring ? "Scanning..." : "Scan Folder"}
            </button>
            <input
              ref={archiveInputRef}
              type="file"
              accept=".zip,.log,.txt,.db,.sqlite,.sqlite3,.json"
              style={{ display: "none" }}
              onChange={(e) => void handleArchiveUpload(e)}
            />
            <button
              type="button"
              className="btn"
              onClick={() => archiveInputRef.current?.click()}
              disabled={monitoring}
              title="Attach a .zip project archive, .log file, or SQLite .db file"
            >
              Attach Zip / File
            </button>
            <input
              ref={folderInputRef}
              type="file"
              multiple
              {...({ webkitdirectory: "" } as Record<string, string>)}
              style={{ display: "none" }}
              onChange={(e) => void handleFolderUpload(e)}
            />
            <button
              type="button"
              className="btn"
              onClick={() => folderInputRef.current?.click()}
              disabled={monitoring}
              title="Select a local project folder directly from your browser"
            >
              Attach Folder
            </button>
            <label className="badge" style={{ display: "inline-flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
              <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} /> Auto
            </label>
            <button type="button" className="btn" onClick={() => { refreshNow(); setRefreshKey((k) => k + 1); }} disabled={loading}>
              Refresh
            </button>
          </div>
        </div>
        {monitorMsg ? <div style={{ padding: "0 18px 14px" }}><span className="badge ok">{monitorMsg}</span></div> : null}
      </div>

      {/* 4 Skydash Gradient KPI Tiles */}
      <div className="grid-cards">
        <div className="kpi-tile" style={{ background: "linear-gradient(135deg, #7DA0FA 0%, #98BDFF 100%)" }}>
          <div className="stat-label">Files & Repos</div>
          <div className="stat-value">{loading ? "—" : fileNodeCount}</div>
          <div className="stat-meta">{repos.length} connected repositor{repos.length === 1 ? "y" : "ies"}</div>
        </div>
        <div className="kpi-tile" style={{ background: "linear-gradient(135deg, #4B49AC 0%, #6866C7 100%)" }}>
          <div className="stat-label">Fixes Applied</div>
          <div className="stat-value">{loading ? "—" : `${appliedFixesCount} / ${fixes.length}`}</div>
          <div className="stat-meta">{fixes.length - appliedFixesCount} pending or reviewed</div>
        </div>
        <div className="kpi-tile" style={{ background: "linear-gradient(135deg, #7978E9 0%, #9392F2 100%)" }}>
          <div className="stat-label">Sessions & Events</div>
          <div className="stat-value">{loading ? "—" : events.length}</div>
          <div className="stat-meta">{sessions.length} sessions · {features.length} features</div>
        </div>
        <div className="kpi-tile" style={{ background: "linear-gradient(135deg, #F3797E 0%, #F79498 100%)" }}>
          <div className="stat-label">Errors Found</div>
          <div className="stat-value">{loading ? "—" : errors.length}</div>
          <div className="stat-meta">
            {latestError?.confidence != null ? `Latest confidence: ${Math.round(latestError.confidence * 100)}%` : "No errors recorded"}
          </div>
        </div>
      </div>

      {/* 2 Balanced Charts (Donut + Horizontal Bars) */}
      <div className="split">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Project Memory Breakdown</h2>
              <p className="card-sub">Distribution across your 5 project layers</p>
            </div>
            <span className="badge info">{donutSegments.total} items</span>
          </div>
          <div className="panel-body">
            {loading ? <LoadingState label="Loading chart..." /> : donutSegments.total === 0 ? (
              <EmptyState title="No data yet" detail="Add features, fixes, repositories, or run a diagnosis to see your breakdown." />
            ) : (
              <div style={{ display: "flex", alignItems: "center", gap: 28, flexWrap: "wrap" }}>
                <svg viewBox="0 0 190 190" width="190" height="190" role="img" aria-label="Project memory breakdown donut chart">
                  <circle cx="95" cy="95" r={donutSegments.radius} fill="none" stroke="var(--bg-elev-2)" strokeWidth="22" />
                  <g transform="rotate(-90 95 95)">
                    {donutSegments.segments.map((seg) => (
                      <circle
                        key={seg.label}
                        cx="95"
                        cy="95"
                        r={seg.radius}
                        fill="none"
                        stroke={seg.color}
                        strokeWidth="22"
                        strokeDasharray={`${seg.dash} ${seg.circumference - seg.dash}`}
                        strokeDashoffset={-seg.offset}
                      />
                    ))}
                  </g>
                  <text x="95" y="92" textAnchor="middle" fontSize="28" fontWeight="700" fill="var(--text)">
                    {donutSegments.total}
                  </text>
                  <text x="95" y="114" textAnchor="middle" fontSize="13" fill="var(--text-soft)">
                    total items
                  </text>
                </svg>

                <div style={{ display: "flex", flexDirection: "column", gap: 10, flex: 1, minWidth: 200 }}>
                  {donutSegments.raw.map((item) => {
                    const pct = donutSegments.total > 0 ? Math.round((item.count / donutSegments.total) * 100) : 0;
                    return (
                      <div key={item.label} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 14 }}>
                        <span style={{ display: "flex", alignItems: "center", gap: 10, color: "var(--text-muted)", fontWeight: 500 }}>
                          <span style={{ width: 12, height: 12, borderRadius: 4, background: item.color, display: "inline-block" }} />
                          {item.label}
                        </span>
                        <span className="mono" style={{ color: "var(--text)", fontWeight: 600 }}>
                          {item.count} ({pct}%)
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Fixes & Health</h2>
              <p className="card-sub">Resolution progress for recorded errors</p>
            </div>
            <button type="button" className="btn" onClick={() => navigate(`/memory?project=${project.id}`)}>Manage Fixes</button>
          </div>
          <div className="panel-body">
            {loading ? <LoadingState label="Loading progress..." /> : (
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                {fixBars.map((bar) => (
                  <div key={bar.label}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13.5, marginBottom: 6 }}>
                      <span style={{ color: "var(--text-muted)", fontWeight: 500 }}>{bar.label}</span>
                      <span className="mono" style={{ color: "var(--text)", fontWeight: 600 }}>{bar.count}</span>
                    </div>
                    <div style={{ height: 12, borderRadius: 999, background: "var(--bg-elev-2)", overflow: "hidden" }}>
                      <div style={{ height: "100%", width: `${bar.widthPct}%`, background: bar.color, borderRadius: 999, transition: "width 0.3s ease" }} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 2 Clean Bottom Lists */}
      <div className="split">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Recent Errors</h2>
              <p className="card-sub">Click any error to see its root cause and fix</p>
            </div>
            <button type="button" className="btn" onClick={() => navigate(`/diagnosis?project=${project.id}`)}>Run Diagnosis</button>
          </div>
          {loading ? <div className="panel-body"><LoadingState label="Loading errors..." /></div> : errors.length === 0 ? (
            <div className="panel-body"><EmptyState title="No errors found" detail="Run an error diagnosis or scan your project folder to check for issues." /></div>
          ) : (
            <ul className="list">
              {errors.slice(0, 5).map((e) => (
                <li
                  className="list-item"
                  key={e.id}
                  role="button"
                  tabIndex={0}
                  style={{ cursor: "pointer" }}
                  onClick={() => navigate(`/diagnosis?project=${project.id}&report=${e.id}`)}
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter" || ev.key === " ") {
                      ev.preventDefault();
                      navigate(`/diagnosis?project=${project.id}&report=${e.id}`);
                    }
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <p className="list-title">{e.likely_cause}</p>
                    <p className="list-meta">{e.error_message}</p>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <span className={`badge ${e.confidence != null && e.confidence >= 0.7 ? "ok" : e.confidence != null ? "warn" : ""}`}>
                      {e.confidence != null ? `${Math.round(e.confidence * 100)}%` : "—"}
                    </span>
                    <div className="list-right" style={{ marginTop: 6 }}>{fmtTime(e.created_at)}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Recent Activity</h2>
              <p className="card-sub">Latest updates across your project</p>
            </div>
            <button type="button" className="btn" onClick={() => navigate(`/timeline?project=${project.id}`)}>Full Timeline</button>
          </div>
          {loading ? <div className="panel-body"><LoadingState label="Loading activity..." /></div> : events.length === 0 ? (
            <div className="panel-body"><EmptyState title="No activity yet" detail="Actions like scans, fixes, and sessions will appear here." /></div>
          ) : (
            <ul className="list">
              {events.slice(0, 5).map((ev) => (
                <li className="list-item" key={`${ev.type}-${ev.id}-${ev.timestamp}`}>
                  <div style={{ minWidth: 0 }}>
                    <p className="list-title">{ev.title}</p>
                    <p className="list-meta">{ev.summary || friendlyEventType(ev.type)}</p>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <span className="badge" style={{ marginBottom: 6 }}>{friendlyEventType(ev.type)}</span>
                    <div className="list-right">{fmtTime(ev.timestamp)}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </>
  );
}
