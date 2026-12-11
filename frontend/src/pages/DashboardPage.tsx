import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { useAutoRefresh } from "../hooks/useAutoRefresh";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { LoadingState } from "../components/LoadingState";
import type { CodingSession, ErrorSummary, GraphResponse, HistoryEvent, Project, Repository } from "../types/api";

type Props = {
  project: Project | null;
  loadingProjects: boolean;
  projectError: string | null;
  backendStatus: "unknown" | "ok" | "down";
  onRetryProjects: () => void;
  onProjectCreated: (project: Project) => void;
};

const TYPE_COLORS: Record<string, string> = {
  project: "#7dd3fc",
  coding_session: "#a78bfa",
  diagnostic_report: "#fb7185",
  file_change: "#fbbf24",
  fix: "#34d399",
  repository: "#60a5fa",
  git_scan: "#22d3ee",
  commit: "#94a3b8",
  agentplay_session: "#f472b6",
  agentplay_event: "#e879f9",
  agentplay_file: "#c084fc",
};

function colorFor(type: string) {
  return TYPE_COLORS[type] || "#9aa8b7";
}

function fmtTime(value: string | null | undefined) {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString();
}

function short(value: string, max = 28) {
  return value.length > max ? value.slice(0, max - 1) + "…" : value;
}

type PNode = { id: string; type: string; label: string; x: number; y: number; z: number };

function layoutPreview(graph: GraphResponse | null, w: number, h: number): { nodes: PNode[]; edges: GraphResponse["edges"] } {
  const nodes = graph?.nodes || [];
  const edges = graph?.edges || [];
  if (nodes.length === 0) return { nodes: [], edges: [] };
  const cx = w / 2;
  const cy = h / 2;
  const project = nodes.find((n) => n.type === "project");
  const others = nodes.filter((n) => n.type !== "project");
  const groups = new Map<string, typeof others>();
  for (const n of others) {
    const arr = groups.get(n.type) || [];
    arr.push(n);
    groups.set(n.type, arr);
  }
  const order = ["repository", "git_scan", "commit", "coding_session", "diagnostic_report", "fix", "file_change", "agentplay_session", "agentplay_event", "agentplay_file"];
  const types = [...groups.keys()].sort((a, b) => (order.indexOf(a) === -1 ? 999 : order.indexOf(a)) - (order.indexOf(b) === -1 ? 999 : order.indexOf(b)));
  const out: PNode[] = [];
  if (project) out.push({ id: project.id, type: project.type, label: project.label, x: cx, y: cy, z: 0 });
  const ringGap = Math.max(58, Math.min(92, (Math.min(w, h) / 2 - 45) / Math.max(1, types.length)));
  types.forEach((type, ringIndex) => {
    const items = groups.get(type) || [];
    const radius = 78 + ringIndex * ringGap;
    items.forEach((node, i) => {
      const angle = -Math.PI / 2 + ringIndex * 0.35 + (i * (Math.PI * 2)) / Math.max(items.length, 1);
      const r = radius + (i % 2 === 0 ? 0 : 10);
      out.push({ id: node.id, type: node.type, label: node.label, x: cx + Math.cos(angle) * r, y: cy + Math.sin(angle) * r, z: ringIndex + 1 });
    });
  });
  if (!project && out.length === 0) {
    others.forEach((node, i) => {
      const angle = (i / Math.max(others.length, 1)) * Math.PI * 2;
      out.push({ id: node.id, type: node.type, label: node.label, x: cx + Math.cos(angle) * 120, y: cy + Math.sin(angle) * 120, z: 1 });
    });
  }
  return { nodes: out, edges };
}

export function DashboardPage({ project, loadingProjects, projectError, backendStatus, onRetryProjects, onProjectCreated }: Props) {
  const [repos, setRepos] = useState<Repository[]>([]);
  const [sessions, setSessions] = useState<CodingSession[]>([]);
  const [errors, setErrors] = useState<ErrorSummary[]>([]);
  const [events, setEvents] = useState<HistoryEvent[]>([]);
  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [timeIndex, setTimeIndex] = useState(100);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const { enabled: autoRefresh, setEnabled: setAutoRefresh, tick, refreshNow } = useAutoRefresh(15000, true);
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const navigate = useNavigate();
  const [newRootPath, setNewRootPath] = useState("");
  const [creatingProject, setCreatingProject] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [graphError, setGraphError] = useState<string | null>(null);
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
      setGraphError(null);
      try {
        const [r, s, e, h, g] = await Promise.all([
          api.getRepositories(projectId),
          api.getSessions(projectId),
          api.getErrors(projectId),
          api.getHistory(projectId),
          api.getGraph(projectId).catch((err) => {
            if (!cancelled) setGraphError(err instanceof Error ? err.message : "Failed to load graph.");
            return null;
          }),
        ]);
        if (cancelled) return;
        setRepos(r);
        setSessions(s);
        setErrors([...e].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()));
        setEvents(h.events || []);
        setGraph(g);
        loadedProjectRef.current = projectId;
        setLastUpdated(new Date().toISOString());
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load dashboard data.");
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
      setError(err instanceof Error ? err.message : "Project scan failed.");
    } finally {
      setMonitoring(false);
    }
  };

  const graphTimes = useMemo(() => {
    const times = (graph?.nodes || [])
      .map((n) => n.timestamp)
      .filter((t): t is string => !!t)
      .map((t) => new Date(t).getTime())
      .filter((t) => Number.isFinite(t))
      .sort((a, b) => a - b);
    return [...new Set(times)];
  }, [graph]);

  const timeCutoff = useMemo(() => {
    if (graphTimes.length === 0) return null;
    const idx = Math.min(graphTimes.length - 1, Math.max(0, Math.round((timeIndex / 100) * (graphTimes.length - 1))));
    return graphTimes[idx];
  }, [graphTimes, timeIndex]);

  const filteredGraph = useMemo(() => {
    if (!graph) return null;
    if (timeCutoff == null) return graph;
    const nodes = graph.nodes.filter((n) => {
      if (!n.timestamp) return true;
      const t = new Date(n.timestamp).getTime();
      return !Number.isFinite(t) || t <= timeCutoff;
    });
    const ids = new Set(nodes.map((n) => n.id));
    const edges = graph.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
    return { ...graph, nodes, edges };
  }, [graph, timeCutoff]);

  const preview = useMemo(() => layoutPreview(filteredGraph, 760, 420), [filteredGraph]);
  const nodePos = useMemo(() => new Map(preview.nodes.map((n) => [n.id, n])), [preview.nodes]);

  const nodeTypes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of graph?.nodes || []) counts.set(n.type, (counts.get(n.type) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [graph]);

  const createProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) { setCreateError("Project name is required."); return; }
    setCreatingProject(true);
    setCreateError(null);
    try {
      const created = await api.createProject({
        name,
        description: newDescription.trim() || null,
        root_path: newRootPath.trim() || null,
      });
      onProjectCreated(created);
      setNewName(""); setNewDescription(""); setNewRootPath("");
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Failed to create project.");
    } finally {
      setCreatingProject(false);
    }
  };

  if (loadingProjects) return <LoadingState label="Loading projects..." />;
  if (projectError) return <ErrorState message={projectError} onRetry={onRetryProjects} />;
  if (!project) {
    return (
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Create your first project</h2>
            <p className="card-sub">Onboarding: create a project (real POST /api/projects), then connect a repo and scan it.</p>
          </div>
          <span className="badge info">onboarding</span>
        </div>
        <div className="panel-body">
          {createError ? <ErrorState message={createError} /> : null}
          <form onSubmit={createProject} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) auto", gap: 12, alignItems: "end" }}>
            <div className="form-field">
              <label htmlFor="p-name">Project name *</label>
              <input id="p-name" className="input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="My Project" />
            </div>
            <div className="form-field">
              <label htmlFor="p-desc">Description (optional)</label>
              <input id="p-desc" className="input" value={newDescription} onChange={(e) => setNewDescription(e.target.value)} placeholder="What this project is" />
            </div>
            <div className="form-field">
              <label htmlFor="p-root">Root path (optional)</label>
              <input id="p-root" className="input mono" value={newRootPath} onChange={(e) => setNewRootPath(e.target.value)} placeholder="C:\\path\\to\\project" />
            </div>
            <button className="btn primary" type="submit" disabled={creatingProject}>{creatingProject ? "Creating..." : "Create project"}</button>
          </form>
          <div className="help" style={{ marginTop: 10 }}>After creating: go to Repositories to connect a local Git repo and run a scan. The 4D graph will populate from real scan/session/diagnosis data.</div>
        </div>
      </div>
    );
  }

  const latestDiagnosis = errors[0];
  const latestEvent = events[0];
  const structureCount = graph?.counts.nodes ?? 0;
  const relationCount = graph?.counts.edges ?? 0;
  const timePoints = graphTimes.length;

  return (
    <>
      {backendStatus === "down" ? (
        <ErrorState message="Backend is not reachable. Start the FastAPI server at the configured base URL, then retry." onRetry={onRetryProjects} />
      ) : null}
      {error ? <ErrorState message={error} onRetry={() => setRefreshKey((k) => k + 1)} /> : null}

      <section className="hero-4d">
        <div className="hero-grid">
          <div>
            <div className="eyebrow">Project Memory Overview</div>
            <h2 className="hero-title">{project.name}</h2>
            <p className="hero-desc">
              {project.description || "Unified view of your project's files, coding sessions, errors, fixes, and timeline."}
            </p>
            <div className="hero-meta">
              <span className="badge info mono">#{project.id}</span>
              <span className="badge">{project.root_path ? "local folder linked" : "no folder linked"}</span>
              <span className="badge">{loading ? "syncing..." : "live"}</span>
              <span className="badge mono">created {fmtTime(project.created_at)}</span>
            </div>
            <div className="btn-row" style={{ marginTop: 12 }}>
              <button type="button" className="btn primary" onClick={() => navigate(`/graph?project=${project.id}`)}>
                Open 4D Knowledge Space
              </button>
              <button type="button" className="btn" onClick={() => void runMonitor()} disabled={monitoring || !project.root_path} title={project.root_path ? "Scan logs, SQLite DB, and git status" : "Configure a root_path first"}>
                {monitoring ? "Scanning..." : "Scan Project Now"}
              </button>
            </div>
            {monitorMsg ? <div className="badge ok" style={{ marginTop: 10 }}>{monitorMsg}</div> : null}
            <div style={{ marginTop: 14 }} className="kv">
              <div className="kv-k">Local folder</div>
              <div className="kv-v mono">{project.root_path || <span style={{ color: "var(--text-soft)" }}>Not configured</span>}</div>
              <div className="kv-k">Inventory</div>
              <div className="kv-v">{loading ? "—" : `${repos.length} repos · ${sessions.length} sessions · ${errors.length} diagnoses`}</div>
              <div className="kv-k">Latest diagnosis</div>
              <div className="kv-v">{latestDiagnosis ? latestDiagnosis.likely_cause : <span style={{ color: "var(--text-soft)" }}>No diagnoses yet</span>}</div>
              <div className="kv-k">Latest activity</div>
              <div className="kv-v">{latestEvent ? `${latestEvent.title} (${fmtTime(latestEvent.timestamp)})` : <span style={{ color: "var(--text-soft)" }}>No activity yet</span>}</div>
            </div>
          </div>

          <div className="dimension-grid">
            <div className="dim-card">
              <div className="dim-k"><span className="dim-dot" style={{ background: "#5eead4" }} />Structure</div>
              <div className="dim-name">Tracked Nodes</div>
              <div className="dim-value">{loading ? "-" : structureCount}</div>
              <div className="dim-meta">Repos, sessions, files, fixes, scans, and diagnostic reports.</div>
            </div>
            <div className="dim-card">
              <div className="dim-k"><span className="dim-dot" style={{ background: "#60a5fa", boxShadow: "0 0 0 4px rgba(96,165,250,.08)" }} />Relationships</div>
              <div className="dim-name">Connections</div>
              <div className="dim-value">{loading ? "-" : relationCount}</div>
              <div className="dim-meta">Links connecting commits, files, errors, and fixes.</div>
            </div>
            <div className="dim-card">
              <div className="dim-k"><span className="dim-dot" style={{ background: "#fbbf24", boxShadow: "0 0 0 4px rgba(251,191,36,.08)" }} />Health State</div>
              <div className="dim-name">Diagnoses</div>
              <div className="dim-value">{loading ? "-" : errors.length}</div>
              <div className="dim-meta">Recorded errors. Latest confidence: {latestDiagnosis?.confidence != null ? `${Math.round(latestDiagnosis.confidence * 100)}%` : "-"}.</div>
            </div>
            <div className="dim-card">
              <div className="dim-k"><span className="dim-dot" style={{ background: "#a78bfa", boxShadow: "0 0 0 4px rgba(167,139,250,.08)" }} />History (4th Dim)</div>
              <div className="dim-name">Timeline Events</div>
              <div className="dim-value">{loading ? "-" : events.length}</div>
              <div className="dim-meta">{timePoints} timestamped snapshots available for 4D replay.</div>
            </div>
          </div>
        </div>
      </section>

      <div className="split">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Project Map Preview</h2>
              <p className="card-sub">Spatial preview of project memory. {lastUpdated ? `Updated ${new Date(lastUpdated).toLocaleTimeString()}.` : ""}</p>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <span className="badge info">{filteredGraph ? `${filteredGraph.nodes.length} nodes / ${filteredGraph.edges.length} edges` : "no graph"}</span>
              <label className="badge" style={{ display: "inline-flex", gap: 6, alignItems: "center", cursor: "pointer" }}><input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} /> auto</label>
              <button className="btn" onClick={refreshNow} disabled={loading}>{loading ? "Refreshing..." : "Refresh"}</button>
            </div>
          </div>
          <div className="panel-body">
            {graphError ? <ErrorState message={graphError} onRetry={() => setRefreshKey((k) => k + 1)} /> : loading ? <LoadingState label="Loading project structure..." /> : !graph || graph.nodes.length === 0 ? (
              <EmptyState title="No graph structure yet" detail="Connect a repository, run a scan, or record sessions/diagnoses to build the project structure." />
            ) : (
              <>
                <div className="structure-map">
                  <div className="structure-map-header">
                    <div>
                      <p className="structure-map-title">Project structure map</p>
                      <p className="structure-map-sub">Nodes are real graph entities. Edges are real relationships.</p>
                    </div>
                    <div className="chip-row">
                      {nodeTypes.slice(0, 4).map(([type, count]) => (
                        <span key={type} className="badge" style={{ color: colorFor(type), borderColor: colorFor(type) + "55" }}>
                          <span className="legend-dot" style={{ background: colorFor(type) }} />{type.replace(/_/g, " ")} {count}
                        </span>
                      ))}
                    </div>
                  </div>
                  <svg viewBox="0 0 760 420" width="100%" height="420" role="img" aria-label="Project structure map">
                    <defs>
                      <radialGradient id="coreGlow" cx="50%" cy="50%" r="50%">
                        <stop offset="0%" stopColor="rgba(94,234,212,.35)" />
                        <stop offset="100%" stopColor="rgba(94,234,212,0)" />
                      </radialGradient>
                    </defs>
                    <g opacity="0.28" stroke="#294056" strokeWidth="1">
                      {[130, 190, 250].map((r) => <circle key={r} cx="380" cy="210" r={r} fill="none" />)}
                      <line x1="380" y1="10" x2="380" y2="410" />
                      <line x1="80" y1="210" x2="680" y2="210" />
                      <line x1="160" y1="60" x2="600" y2="360" />
                      <line x1="600" y1="60" x2="160" y2="360" />
                    </g>
                    {preview.edges.map((edge) => {
                      const a = nodePos.get(edge.source);
                      const b = nodePos.get(edge.target);
                      if (!a || !b) return null;
                      return <line key={edge.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#6ea3c8" strokeOpacity="0.28" strokeWidth="1.2" />;
                    })}
                    {preview.nodes.map((node) => {
                      const isProject = node.type === "project";
                      const r = isProject ? 24 : 11 + Math.max(0, 4 - node.z);
                      return (
                        <g key={node.id} transform={`translate(${node.x},${node.y})`}>
                          {isProject ? <circle r="42" fill="url(#coreGlow)" /> : null}
                          <circle r={r + (isProject ? 4 : 2)} fill="none" stroke={colorFor(node.type)} strokeOpacity="0.45" />
                          <circle r={r} fill={isProject ? "#14303a" : "#111b26"} stroke={colorFor(node.type)} strokeWidth={isProject ? 2 : 1.4} />
                          <text textAnchor="middle" dy="4" fontSize={isProject ? "10" : "8"} fill={colorFor(node.type)} style={{ fontFamily: "var(--mono)", fontWeight: 700 }}>
                            {isProject ? "CORE" : node.type.split("_").slice(0, 2).map((s) => s[0]?.toUpperCase() || "").join("")}
                          </text>
                          {isProject || node.z <= 1 ? (
                            <text textAnchor="middle" dy={r + 14} fontSize="10" fill="#c7d7e5" style={{ fontFamily: "var(--sans)" }}>
                              {short(node.label, isProject ? 28 : 20)}
                            </text>
                          ) : null}
                        </g>
                      );
                    })}
                  </svg>
                </div>
                <div className="timebar">
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", marginBottom: 8 }}>
                    <div style={{ fontSize: 12, fontWeight: 650, color: "var(--text)" }}>D4 Time scrubber</div>
                    <span className="badge">{timeCutoff ? `up to ${new Date(timeCutoff).toLocaleString()}` : "no timestamps"}</span>
                  </div>
                  <div className="timebar-row">
                    <span style={{ fontSize: 11, color: "var(--text-soft)" }}>past</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={graphTimes.length === 0 ? 100 : timeIndex}
                      onChange={(e) => setTimeIndex(Number(e.target.value))}
                      disabled={graphTimes.length === 0}
                      aria-label="Time scrubber"
                    />
                    <span style={{ fontSize: 11, color: "var(--text-soft)" }}>now</span>
                  </div>
                  <div className="timebar-meta">
                    <span>{graphTimes.length > 0 ? new Date(graphTimes[0]).toLocaleDateString() : "-"}</span>
                    <span>{graphTimes.length > 0 ? `${Math.max(1, Math.round((timeIndex / 100) * graphTimes.length))}/${graphTimes.length} time points` : "timestamped nodes will enable replay"}</span>
                    <span>{graphTimes.length > 0 ? new Date(graphTimes[graphTimes.length - 1]).toLocaleDateString() : "-"}</span>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Recent Diagnoses</h2>
              <p className="card-sub">Click any diagnosis to inspect root-cause evidence</p>
            </div>
            <span className="badge">{errors.length} total</span>
          </div>
          {loading ? <div className="panel-body"><LoadingState label="Loading diagnoses..." /></div> : errors.length === 0 ? (
            <div className="panel-body"><EmptyState title="No diagnoses yet" detail="Run a diagnosis from the Error Diagnosis page to see evidence and confidence signals here." /></div>
          ) : (
            <ul className="list">
              {errors.slice(0, 6).map((e) => (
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
                      {e.confidence != null ? `${Math.round(e.confidence * 100)}%` : "-"}
                    </span>
                    <div className="list-right" style={{ marginTop: 6 }}>{fmtTime(e.created_at)}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Recent Activity</h2>
            <p className="card-sub">Combined project history across sessions, scans, fixes, and diagnoses</p>
          </div>
          <span className="badge">{events.length} events</span>
        </div>
        {loading ? <div className="panel-body"><LoadingState label="Loading activity..." /></div> : events.length === 0 ? (
          <div className="panel-body"><EmptyState title="No activity yet" detail="Project activity will appear here as sessions, diagnoses, scans, and file changes are recorded." /></div>
        ) : (
          <ul className="list">
            {events.slice(0, 10).map((ev) => (
              <li className="list-item" key={`${ev.type}-${ev.id}-${ev.timestamp}`}>
                <div style={{ minWidth: 0 }}>
                  <p className="list-title">{ev.title}</p>
                  <p className="list-meta">{ev.summary || ev.type}</p>
                </div>
                <div style={{ textAlign: "right" }}>
                  <span className="badge" style={{ marginBottom: 6 }}>{ev.type}</span>
                  <div className="list-right">{fmtTime(ev.timestamp)}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}



