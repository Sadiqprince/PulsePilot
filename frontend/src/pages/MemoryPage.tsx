import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { useAutoRefresh } from "../hooks/useAutoRefresh";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { LoadingState } from "../components/LoadingState";
import type { CodingSession, ErrorSummary, FixRecord, Project } from "../types/api";

type Props = { project: Project | null };

function fmt(value: string | null | undefined) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

export function MemoryPage({ project }: Props) {
  const navigate = useNavigate();
  const [fixes, setFixes] = useState<FixRecord[]>([]);
  const [sessions, setSessions] = useState<CodingSession[]>([]);
  const [reports, setReports] = useState<ErrorSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [fixDesc, setFixDesc] = useState("");
  const [fixReportId, setFixReportId] = useState<string>("");
  const [savingFix, setSavingFix] = useState(false);
  const [busyFixId, setBusyFixId] = useState<number | null>(null);

  const [sessionTitle, setSessionTitle] = useState("");
  const [sessionSummary, setSessionSummary] = useState("");
  const [sessionTranscript, setSessionTranscript] = useState("");
  const [savingSession, setSavingSession] = useState(false);

  const [actionError, setActionError] = useState<string | null>(null);
  const loadedProjectRef = useRef<number | null>(null);
  const { tick } = useAutoRefresh(15000, true);
  const projectId = project?.id ?? null;

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    const isInitial = loadedProjectRef.current !== projectId;
    (async () => {
      if (isInitial) setLoading(true);
      setError(null);
      try {
        const [f, s, r] = await Promise.all([
          api.getFixes(projectId),
          api.getSessions(projectId),
          api.getErrors(projectId),
        ]);
        if (cancelled) return;
        setFixes(f);
        setSessions(s);
        setReports(r);
        loadedProjectRef.current = projectId;
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load fixes and sessions.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [projectId, refreshKey, tick]);

  const handleAddFix = async (e: FormEvent) => {
    e.preventDefault();
    if (!projectId || !fixDesc.trim()) return;
    setSavingFix(true);
    setActionError(null);
    try {
      await api.createFix({
        project_id: projectId,
        description: fixDesc.trim(),
        report_id: fixReportId ? Number(fixReportId) : null,
        status: "suggested",
      });
      setFixDesc("");
      setFixReportId("");
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to add fix.");
    } finally {
      setSavingFix(false);
    }
  };

  const handleFixStatus = async (fixId: number, status: "suggested" | "applied" | "rejected") => {
    setBusyFixId(fixId);
    setActionError(null);
    try {
      const updated = await api.updateFix(fixId, status);
      setFixes((prev) => prev.map((f) => (f.id === fixId ? updated : f)));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to update fix status.");
    } finally {
      setBusyFixId(null);
    }
  };

  const handleAddSession = async (e: FormEvent) => {
    e.preventDefault();
    if (!projectId || !sessionTitle.trim()) return;
    setSavingSession(true);
    setActionError(null);
    try {
      await api.createSession({
        project_id: projectId,
        title: sessionTitle.trim(),
        source: "manual_ui",
        summary: sessionSummary.trim() || null,
        transcript: sessionTranscript.trim() || null,
      });
      setSessionTitle("");
      setSessionSummary("");
      setSessionTranscript("");
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to log session.");
    } finally {
      setSavingSession(false);
    }
  };

  if (!project) {
    return <EmptyState title="No project selected" detail="Select or create a project to manage fixes and coding sessions." />;
  }

  return (
    <>
      {error ? <ErrorState message={error} onRetry={() => setRefreshKey((k) => k + 1)} /> : null}
      {actionError ? <ErrorState message={actionError} /> : null}

      <div className="split">
        {/* Fixes Panel */}
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Fixes & Resolutions</h2>
              <p className="card-sub">Track suggested fixes from diagnoses or add your own, then mark them applied or rejected.</p>
            </div>
            <span className="badge info">{fixes.length} fixes</span>
          </div>
          <div className="panel-body">
            <form className="form" onSubmit={handleAddFix} style={{ marginBottom: 16 }}>
              <div className="form-field">
                <label htmlFor="fix-desc">Add a fix or resolution *</label>
                <input
                  id="fix-desc"
                  className="input"
                  value={fixDesc}
                  onChange={(e) => setFixDesc(e.target.value)}
                  placeholder="e.g., Add missing SQLite table migration on startup"
                  required
                />
              </div>
              <div className="form-row">
                <div className="form-field">
                  <label htmlFor="fix-report">Link to diagnosis (optional)</label>
                  <select id="fix-report" className="select" value={fixReportId} onChange={(e) => setFixReportId(e.target.value)}>
                    <option value="">None</option>
                    {reports.map((r) => (
                      <option key={r.id} value={r.id}>#{r.id}: {r.likely_cause.slice(0, 48)}</option>
                    ))}
                  </select>
                </div>
                <div className="form-field" style={{ justifyContent: "flex-end" }}>
                  <button type="submit" className="btn primary" disabled={savingFix || !fixDesc.trim()}>
                    {savingFix ? "Saving..." : "+ Add Fix"}
                  </button>
                </div>
              </div>
            </form>

            {loading ? <LoadingState label="Loading fixes..." /> : fixes.length === 0 ? (
              <EmptyState title="No fixes yet" detail="Run an error diagnosis or add a fix above to track resolutions." />
            ) : (
              <ul className="list" style={{ border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden" }}>
                {fixes.map((fix) => {
                  const statusCls = fix.status === "applied" ? "ok" : fix.status === "rejected" ? "err" : "warn";
                  return (
                    <li key={fix.id} className="list-item" style={{ display: "block" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start" }}>
                        <div style={{ minWidth: 0 }}>
                          <p className="list-title">{fix.description}</p>
                          <p className="list-meta">
                            Created {fmt(fix.created_at)}
                            {fix.applied_at ? ` · Applied ${fmt(fix.applied_at)}` : ""}
                          </p>
                        </div>
                        <span className={`badge ${statusCls}`}>{fix.status}</span>
                      </div>
                      <div className="btn-row" style={{ marginTop: 8 }}>
                        {fix.status !== "applied" ? (
                          <button type="button" className="btn" disabled={busyFixId === fix.id} onClick={() => void handleFixStatus(fix.id, "applied")}>
                            Mark Applied
                          </button>
                        ) : null}
                        {fix.status !== "rejected" ? (
                          <button type="button" className="btn" disabled={busyFixId === fix.id} onClick={() => void handleFixStatus(fix.id, "rejected")}>
                            Reject
                          </button>
                        ) : null}
                        {fix.status !== "suggested" ? (
                          <button type="button" className="btn" disabled={busyFixId === fix.id} onClick={() => void handleFixStatus(fix.id, "suggested")}>
                            Re-open
                          </button>
                        ) : null}
                        {fix.report_id ? (
                          <button type="button" className="btn" onClick={() => navigate(`/diagnosis?project=${project.id}&report=${fix.report_id}`)}>
                            Report #{fix.report_id}
                          </button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* Coding Sessions & Decisions Panel */}
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Sessions & Decisions</h2>
              <p className="card-sub">Log coding sessions, architectural decisions, or feature milestones into project memory.</p>
            </div>
            <span className="badge info">{sessions.length} sessions</span>
          </div>
          <div className="panel-body">
            <form className="form" onSubmit={handleAddSession} style={{ marginBottom: 16 }}>
              <div className="form-field">
                <label htmlFor="session-title">Session / Decision Title *</label>
                <input
                  id="session-title"
                  className="input"
                  value={sessionTitle}
                  onChange={(e) => setSessionTitle(e.target.value)}
                  placeholder="e.g., Switched auth to Supabase"
                  required
                />
              </div>
              <div className="form-field">
                <label htmlFor="session-summary">Summary</label>
                <input
                  id="session-summary"
                  className="input"
                  value={sessionSummary}
                  onChange={(e) => setSessionSummary(e.target.value)}
                  placeholder="Why this decision was made or what changed"
                />
              </div>
              <div className="form-field">
                <label htmlFor="session-notes">Detailed Notes (optional)</label>
                <textarea
                  id="session-notes"
                  className="textarea"
                  value={sessionTranscript}
                  onChange={(e) => setSessionTranscript(e.target.value)}
                  placeholder="Optional context, tradeoffs, or session notes..."
                />
              </div>
              <div className="btn-row">
                <button type="submit" className="btn primary" disabled={savingSession || !sessionTitle.trim()}>
                  {savingSession ? "Saving..." : "+ Log Session"}
                </button>
              </div>
            </form>

            {loading ? <LoadingState label="Loading sessions..." /> : sessions.length === 0 ? (
              <EmptyState title="No sessions logged" detail="Log a coding session or key decision above to see it in your 4D Knowledge Space." />
            ) : (
              <ul className="list" style={{ border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden" }}>
                {sessions.map((s) => (
                  <li key={s.id} className="list-item" style={{ display: "block" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start" }}>
                      <div style={{ minWidth: 0 }}>
                        <p className="list-title">{s.title}</p>
                        <p className="list-meta">{s.summary || "No summary provided"}</p>
                      </div>
                      <span className="badge">{s.source}</span>
                    </div>
                    <div style={{ fontSize: 11, color: "var(--text-soft)", marginTop: 6 }}>{fmt(s.created_at)}</div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
