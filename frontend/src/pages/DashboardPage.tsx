import { useEffect, useState } from "react";
import { api } from "../api/client";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { LoadingState } from "../components/LoadingState";
import type { CodingSession, ErrorSummary, HistoryEvent, Project, Repository } from "../types/api";

type Props = {
  project: Project | null;
  loadingProjects: boolean;
  projectError: string | null;
  backendStatus: "unknown" | "ok" | "down";
  onRetryProjects: () => void;
};

function fmtTime(value: string | null | undefined) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString();
}

export function DashboardPage({ project, loadingProjects, projectError, backendStatus, onRetryProjects }: Props) {
  const [repos, setRepos] = useState<Repository[]>([]);
  const [sessions, setSessions] = useState<CodingSession[]>([]);
  const [errors, setErrors] = useState<ErrorSummary[]>([]);
  const [events, setEvents] = useState<HistoryEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const projectId = project?.id ?? null;

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const [r, s, e, h] = await Promise.all([
          api.getRepositories(projectId),
          api.getSessions(projectId),
          api.getErrors(projectId),
          api.getHistory(projectId),
        ]);
        if (cancelled) return;
        setRepos(r);
        setSessions(s);
        setErrors(e);
        setEvents(h.events || []);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load dashboard data.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, refreshKey]);

  if (loadingProjects) return <LoadingState label="Loading projects..." />;
  if (projectError) return <ErrorState message={projectError} onRetry={onRetryProjects} />;
  if (!project) {
    return (
      <EmptyState
        title="No project selected"
        detail="Create a project via the backend API (/docs) or select one from the project picker to view dashboard data."
      />
    );
  }

  const repoCount = loading ? "—" : repos.length;
  const sessionCount = loading ? "—" : sessions.length;
  const diagnosisCount = loading ? "—" : errors.length;
  const activityCount = loading ? "—" : events.length;

  return (
    <>
      {backendStatus === "down" ? (
        <ErrorState message="Backend is not reachable. Start the FastAPI server at the configured base URL, then retry." onRetry={onRetryProjects} />
      ) : null}
      {error ? <ErrorState message={error} onRetry={() => setRefreshKey((k) => k + 1)} /> : null}

      <div className="grid-cards">
        <div className="card">
          <div className="stat-label">Repositories</div>
          <div className="stat-value">{repoCount}</div>
          <div className="stat-meta">Connected to this project</div>
        </div>
        <div className="card">
          <div className="stat-label">Coding sessions</div>
          <div className="stat-value">{sessionCount}</div>
          <div className="stat-meta">Imported / recorded sessions</div>
        </div>
        <div className="card">
          <div className="stat-label">Diagnoses</div>
          <div className="stat-value">{diagnosisCount}</div>
          <div className="stat-meta">Saved diagnostic reports</div>
        </div>
        <div className="card">
          <div className="stat-label">Recent activity</div>
          <div className="stat-value">{activityCount}</div>
          <div className="stat-meta">History events for this project</div>
        </div>
      </div>

      <div className="split">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Project details</h2>
              <p className="card-sub">From GET /api/projects/{`{id}`}</p>
            </div>
            <span className="badge info mono">#{project.id}</span>
          </div>
          <div className="panel-body">
            <div className="kv">
              <div className="kv-k">Name</div><div className="kv-v">{project.name}</div>
              <div className="kv-k">Description</div><div className="kv-v">{project.description || <span style={{ color: "var(--text-soft)" }}>No description</span>}</div>
              <div className="kv-k">Root path</div><div className="kv-v mono">{project.root_path || <span style={{ color: "var(--text-soft)" }}>Not configured</span>}</div>
              <div className="kv-k">Created</div><div className="kv-v mono">{fmtTime(project.created_at)}</div>
            </div>
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Recent diagnoses</h2>
              <p className="card-sub">Latest saved reports</p>
            </div>
            <span className="badge">{errors.length} total</span>
          </div>
          {loading ? <div className="panel-body"><LoadingState label="Loading diagnoses..." /></div> : errors.length === 0 ? (
            <div className="panel-body"><EmptyState title="No diagnoses yet" detail="Run a diagnosis from the Diagnosis page to see results here." /></div>
          ) : (
            <ul className="list">
              {errors.slice(0, 5).map((e) => (
                <li className="list-item" key={e.id}>
                  <div style={{ minWidth: 0 }}>
                    <p className="list-title">{e.likely_cause}</p>
                    <p className="list-meta">{e.error_message}</p>
                  </div>
                  <div className="list-right">
                    <div>{e.confidence != null ? `${Math.round(e.confidence * 100)}%` : "—"}</div>
                    <div style={{ marginTop: 4, color: "var(--text-muted)" }}>#{e.id}</div>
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
            <h2 className="panel-title">Recent activity</h2>
            <p className="card-sub">Combined project history</p>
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
