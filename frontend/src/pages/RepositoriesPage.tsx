import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import { useAutoRefresh } from "../hooks/useAutoRefresh";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { LoadingState } from "../components/LoadingState";
import type { GitScan, Project, Repository } from "../types/api";

type Props = { project: Project | null };

function fmt(value: string | null | undefined) {
  if (!value) return "-";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

export function RepositoriesPage({ project }: Props) {
  const [repos, setRepos] = useState<Repository[]>([]);
  const [scans, setScans] = useState<GitScan[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [busyRepoId, setBusyRepoId] = useState<number | "all" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const [repoName, setRepoName] = useState("");
  const [repoPath, setRepoPath] = useState("");
  const [repoRemote, setRepoRemote] = useState("");
  const [addingRepo, setAddingRepo] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const loadedProjectRef = useRef<number | null>(null);
  const { enabled: autoRefresh, setEnabled: setAutoRefresh, tick, refreshNow } = useAutoRefresh(15000, true);

  const projectId = project?.id ?? null;

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    const isInitialForProject = loadedProjectRef.current !== projectId;
    (async () => {
      if (isInitialForProject) setLoading(true);
      setError(null);
      try {
        const [r, s] = await Promise.all([api.getRepositories(projectId), api.getGitScans(projectId)]);
        if (cancelled) return;
        setRepos(r);
        setScans(s);
        loadedProjectRef.current = projectId;
        setLastUpdated(new Date().toISOString());
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load repositories.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [projectId, refreshKey, tick]);

  const latestScanByRepo = useMemo(() => {
    const map = new Map<number, GitScan>();
    for (const scan of scans) {
      const prev = map.get(scan.repository_id);
      if (!prev) { map.set(scan.repository_id, scan); continue; }
      const a = new Date(prev.scanned_at).getTime();
      const b = new Date(scan.scanned_at).getTime();
      if ((Number.isNaN(a) ? 0 : a) < (Number.isNaN(b) ? 0 : b)) map.set(scan.repository_id, scan);
    }
    return map;
  }, [scans]);

  const scanAll = async () => {
    if (!projectId) return;
    setBusyRepoId("all");
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await api.scanAll(projectId);
      setActionMessage(`Scanned ${res.scanned} repo(s). ${res.failed ? `${res.failed} failed.` : "No failures."}`);
      setRefreshKey((k) => k + 1);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Scan-all failed.");
    } finally {
      setBusyRepoId(null);
    }
  };

  const scanOne = async (repoId: number) => {
    setBusyRepoId(repoId);
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await api.scanRepository(repoId);
      setActionMessage(`Scanned ${res.repository}: ${res.changed_count} changed, ${res.staged_count} staged, ${res.untracked_count} untracked.`);
      setRefreshKey((k) => k + 1);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Repository scan failed.");
    } finally {
      setBusyRepoId(null);
    }
  };

  const addRepository = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    const name = repoName.trim();
    const local_path = repoPath.trim();
    if (!name || !local_path) {
      setActionError("Repository name and local path are required.");
      return;
    }
    setAddingRepo(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await api.createRepository({
        project_id: projectId,
        name,
        local_path,
        remote_url: repoRemote.trim() || null,
      });
      setActionMessage(res.message || `Repository "${res.name}" connected.`);
      setRepoName("");
      setRepoPath("");
      setRepoRemote("");
      setRefreshKey((k) => k + 1);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Failed to connect repository.");
    } finally {
      setAddingRepo(false);
    }
  };

  if (!project) return <EmptyState title="No project selected" detail="Select a project to view repositories." />;

  return (
    <>
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Connect repository</h2>
            <p className="card-sub">Register a local git repo for this project (real POST /api/repositories).</p>
          </div>
          <span className="badge info mono">project #{project.id}</span>
        </div>
        <div className="panel-body">
          <form onSubmit={addRepository} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1.4fr) minmax(0,1fr) auto", gap: 12, alignItems: "end" }}>
            <div className="form-field">
              <label htmlFor="repo-name">Name *</label>
              <input id="repo-name" className="input" value={repoName} onChange={(e) => setRepoName(e.target.value)} placeholder="PulsePilot" />
            </div>
            <div className="form-field">
              <label htmlFor="repo-path">Local path *</label>
              <input id="repo-path" className="input mono" value={repoPath} onChange={(e) => setRepoPath(e.target.value)} placeholder="C:\\\\path\\\\to\\\\repo" />
            </div>
            <div className="form-field">
              <label htmlFor="repo-remote">Remote URL (optional)</label>
              <input id="repo-remote" className="input mono" value={repoRemote} onChange={(e) => setRepoRemote(e.target.value)} placeholder="https://github.com/org/repo.git" />
            </div>
            <button className="btn primary" type="submit" disabled={addingRepo || !projectId}>{addingRepo ? "Connecting..." : "Connect repo"}</button>
          </form>
          <div className="help" style={{ marginTop: 10 }}>Use a local Git working tree path on the backend machine. Then run Scan/Scan all to populate graph & history.</div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Repositories</h2>
            <p className="card-sub">Connected repositories for project #{project.id}. Scan data from /api/git-scans.</p>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span className="badge">{repos.length} repos</span>
            <label className="badge" style={{ display: "inline-flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
              <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} /> auto-refresh
            </label>
            <span className="badge mono">{lastUpdated ? `updated ${new Date(lastUpdated).toLocaleTimeString()}` : "not loaded"}</span>
            <button className="btn" onClick={refreshNow} disabled={loading || busyRepoId !== null}>{loading ? "Refreshing..." : "Refresh"}</button>
            <button className="btn primary" onClick={scanAll} disabled={loading || busyRepoId !== null || repos.length === 0}>
              {busyRepoId === "all" ? "Scanning all..." : "Scan all"}
            </button>
          </div>
        </div>
        <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {actionError ? <ErrorState message={actionError} /> : null}
          {actionMessage ? <div className="card" style={{ boxShadow: "none", padding: 12, borderColor: "rgba(110,231,183,.22)", background: "rgba(110,231,183,.06)", color: "#d8fff0", fontSize: 13 }}>{actionMessage}</div> : null}

          {loading ? <LoadingState label="Loading repositories..." /> : error ? <ErrorState message={error} onRetry={() => setRefreshKey((k) => k + 1)} /> : repos.length === 0 ? (
            <EmptyState title="No repositories connected" detail="Register a repository via the backend API (POST /api/repositories), then scan it to see branch and commit status here." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Repository</th>
                    <th>Branch</th>
                    <th>Latest commit</th>
                    <th>Working tree</th>
                    <th>Last scan</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {repos.map((repo) => {
                    const scan = latestScanByRepo.get(repo.id);
                    return (
                      <tr key={repo.id}>
                        <td style={{ minWidth: 240 }}>
                          <div style={{ fontWeight: 600, color: "var(--text)", marginBottom: 4 }}>{repo.name}</div>
                          <div className="mono" style={{ fontSize: 11, color: "var(--text-muted)", wordBreak: "break-word" }}>{repo.local_path}</div>
                          {repo.remote_url ? <div style={{ fontSize: 11, color: "var(--text-soft)", marginTop: 4, wordBreak: "break-word" }}>{repo.remote_url}</div> : null}
                        </td>
                        <td>{scan?.branch ? <span className="pill">{scan.branch}</span> : <span style={{ color: "var(--text-soft)" }}>Never scanned</span>}</td>
                        <td style={{ minWidth: 260 }}>
                          {scan?.head_commit ? (
                            <>
                              <div className="mono" style={{ fontSize: 12, color: "var(--text)" }}>{scan.head_commit.slice(0, 12)}</div>
                              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>{scan.commit_subject || "—"}</div>
                            </>
                          ) : <span style={{ color: "var(--text-soft)" }}>—</span>}
                        </td>
                        <td>
                          {scan ? (
                            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                              <span className="badge">{scan.changed_count} changed</span>
                              <span className="badge">{scan.staged_count} staged</span>
                              <span className="badge">{scan.untracked_count} untracked</span>
                            </div>
                          ) : <span style={{ color: "var(--text-soft)" }}>No scan data</span>}
                        </td>
                        <td className="mono" style={{ fontSize: 12, color: "var(--text-muted)" }}>{fmt(scan?.scanned_at)}</td>
                        <td>
                          <button className="btn" onClick={() => void scanOne(repo.id)} disabled={busyRepoId !== null}>
                            {busyRepoId === repo.id ? "Scanning..." : "Scan"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Recent scans</h2>
            <p className="card-sub">Latest saved repository snapshots and recent commits</p>
          </div>
          <span className="badge">{scans.length} scans</span>
        </div>
        <div className="panel-body">
          {loading ? <LoadingState label="Loading scans..." /> : scans.length === 0 ? (
            <EmptyState title="No scans yet" detail="Scan a repository to store branch, commit, and working-tree status." />
          ) : (
            <ul className="list" style={{ border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden" }}>
              {scans.slice(0, 12).map((scan) => (
                <li key={scan.id} className="list-item" style={{ display: "block" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", flexWrap: "wrap" }}>
                    <div style={{ minWidth: 0 }}>
                      <p className="list-title" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                        <span>{scan.repository || `Repository #${scan.repository_id}`}</span>
                        {scan.branch ? <span className="pill">{scan.branch}</span> : null}
                        <span className="mono" style={{ fontSize: 11, color: "var(--text-soft)" }}>scan #{scan.id}</span>
                      </p>
                      <p className="list-meta">{scan.commit_subject || "No commit subject"} {scan.head_commit ? <span className="mono" style={{ color: "var(--text-soft)" }}>({scan.head_commit.slice(0, 12)})</span> : null}</p>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <div className="list-right">{fmt(scan.scanned_at)}</div>
                      <div style={{ marginTop: 6, display: "flex", gap: 6, justifyContent: "flex-end", flexWrap: "wrap" }}>
                        <span className="badge">{scan.changed_count} changed</span>
                        <span className="badge">{scan.staged_count} staged</span>
                        <span className="badge">{scan.untracked_count} untracked</span>
                      </div>
                    </div>
                  </div>

                  {scan.working_tree?.length > 0 ? (
                    <details style={{ marginTop: 10 }}>
                      <summary style={{ cursor: "pointer", fontSize: 12, color: "var(--text-muted)", fontWeight: 600 }}>Working tree ({scan.working_tree.length})</summary>
                      <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
                        {scan.working_tree.slice(0, 20).map((item, idx) => (
                          <div key={`${scan.id}-${idx}-${item.file}`} className="mono" style={{ fontSize: 12, color: "var(--text-muted)" }}>
                            <span className="pill" style={{ marginRight: 8 }}>{item.status || "?"}</span>{item.file}
                          </div>
                        ))}
                      </div>
                    </details>
                  ) : null}

                  {scan.recent_commits?.length > 0 ? (
                    <details style={{ marginTop: 10 }}>
                      <summary style={{ cursor: "pointer", fontSize: 12, color: "var(--text-muted)", fontWeight: 600 }}>Recent commits ({scan.recent_commits.length})</summary>
                      <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 8 }}>
                        {scan.recent_commits.slice(0, 8).map((c) => (
                          <div key={`${scan.id}-${c.hash}`} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 12 }}>
                            <div style={{ minWidth: 0 }}>
                              <span className="mono" style={{ color: "var(--text-soft)", marginRight: 8 }}>{c.short_hash || c.hash.slice(0, 8)}</span>
                              <span style={{ color: "var(--text)" }}>{c.subject}</span>
                              <span style={{ color: "var(--text-soft)" }}> — {c.author}</span>
                            </div>
                            <div className="mono" style={{ color: "var(--text-soft)", whiteSpace: "nowrap" }}>{fmt(c.timestamp)}</div>
                          </div>
                        ))}
                      </div>
                    </details>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </>
  );
}



