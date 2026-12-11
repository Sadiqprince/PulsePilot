import { useMemo, useState } from "react";
import { api } from "../api/client";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { LoadingState } from "../components/LoadingState";
import type { DiagnosisReport, Project } from "../types/api";

type Props = { project: Project | null };

function linesToArray(value: string): string[] {
  return value
    .split(/\r?\n|,/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function fmt(value: string | null | undefined) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

function confidenceLabel(confidence: number | null) {
  if (confidence == null) return { text: "Unknown", tone: "badge" };
  const pct = Math.round(confidence * 100);
  if (pct >= 75) return { text: `${pct}% confidence`, tone: "badge ok" };
  if (pct >= 45) return { text: `${pct}% confidence`, tone: "badge warn" };
  return { text: `${pct}% confidence`, tone: "badge err" };
}

export function DiagnosisPage({ project }: Props) {
  const [errorMessage, setErrorMessage] = useState("");
  const [logs, setLogs] = useState("");
  const [stackTrace, setStackTrace] = useState("");
  const [dbEvents, setDbEvents] = useState("");
  const [sourceFiles, setSourceFiles] = useState("");
  const [gitChanges, setGitChanges] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [report, setReport] = useState<DiagnosisReport | null>(null);

  const canSubmit = !!project && errorMessage.trim().length > 0 && !submitting;

  const payloadPreviewCount = useMemo(() => {
    return {
      logs: linesToArray(logs).length,
      database_events: linesToArray(dbEvents).length,
      source_files: linesToArray(sourceFiles).length,
      git_changes: linesToArray(gitChanges).length,
    };
  }, [logs, dbEvents, sourceFiles, gitChanges]);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project) return;
    const msg = errorMessage.trim();
    if (!msg) {
      setSubmitError("Error message is required.");
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const result = await api.diagnose({
        project_id: project.id,
        error_message: msg,
        logs: linesToArray(logs),
        stack_trace: stackTrace.trim() || null,
        database_events: linesToArray(dbEvents),
        source_files: linesToArray(sourceFiles),
        git_changes: linesToArray(gitChanges),
      });
      setReport(result);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Diagnosis request failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const clear = () => {
    setErrorMessage("");
    setLogs("");
    setStackTrace("");
    setDbEvents("");
    setSourceFiles("");
    setGitChanges("");
    setSubmitError(null);
  };

  if (!project) return <EmptyState title="No project selected" detail="Select a project to run a diagnosis." />;

  const conf = confidenceLabel(report?.confidence ?? null);

  return (
    <>
      <div className="split">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Run diagnosis</h2>
              <p className="card-sub">Submit evidence to POST /api/diagnose for project #{project.id}</p>
            </div>
            <span className="badge info mono">project #{project.id}</span>
          </div>
          <div className="panel-body">
            <form onSubmit={onSubmit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {submitError ? <ErrorState message={submitError} /> : null}

              <div className="form-field">
                <label htmlFor="err-msg">Error message *</label>
                <textarea
                  id="err-msg"
                  className="textarea"
                  style={{ minHeight: 90 }}
                  placeholder="e.g. sqlite3.OperationalError: no such table: users"
                  value={errorMessage}
                  onChange={(e) => setErrorMessage(e.target.value)}
                  required
                />
                <div className="help">Required. This is sent as <span className="mono">error_message</span>.</div>
              </div>

              <div className="form-grid">
                <div className="form-field">
                  <label htmlFor="logs">Logs (one per line)</label>
                  <textarea id="logs" className="textarea" placeholder="Paste relevant log lines..." value={logs} onChange={(e) => setLogs(e.target.value)} />
                  <div className="help">{payloadPreviewCount.logs} line(s) will be sent as <span className="mono">logs[]</span>.</div>
                </div>
                <div className="form-field">
                  <label htmlFor="db-events">Database events (one per line)</label>
                  <textarea id="db-events" className="textarea" placeholder="e.g. SQLite reported no such table: users" value={dbEvents} onChange={(e) => setDbEvents(e.target.value)} />
                  <div className="help">{payloadPreviewCount.database_events} line(s) as <span className="mono">database_events[]</span>.</div>
                </div>
              </div>

              <div className="form-field">
                <label htmlFor="stack">Stack trace (optional)</label>
                <textarea id="stack" className="textarea" style={{ minHeight: 140 }} placeholder="Paste stack trace..." value={stackTrace} onChange={(e) => setStackTrace(e.target.value)} />
              </div>

              <div className="form-grid">
                <div className="form-field">
                  <label htmlFor="source-files">Source files (one per line or comma-separated)</label>
                  <textarea id="source-files" className="textarea" placeholder="app/main.py&#10;app/models.py" value={sourceFiles} onChange={(e) => setSourceFiles(e.target.value)} />
                  <div className="help">{payloadPreviewCount.source_files} item(s) as <span className="mono">source_files[]</span>.</div>
                </div>
                <div className="form-field">
                  <label htmlFor="git-changes">Git changes (one per line)</label>
                  <textarea id="git-changes" className="textarea" placeholder="M app/main.py&#10;A migrations/001.sql" value={gitChanges} onChange={(e) => setGitChanges(e.target.value)} />
                  <div className="help">{payloadPreviewCount.git_changes} item(s) as <span className="mono">git_changes[]</span>.</div>
                </div>
              </div>

              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <button type="submit" className="btn primary" disabled={!canSubmit}>
                  {submitting ? "Running diagnosis..." : "Run diagnosis"}
                </button>
                <button type="button" className="btn" onClick={clear} disabled={submitting}>Clear</button>
                <span style={{ fontSize: 12, color: "var(--text-soft)" }}>
                  Sends real request to backend. No fields are invented.
                </span>
              </div>
            </form>
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Diagnosis result</h2>
              <p className="card-sub">Response from POST /api/diagnose</p>
            </div>
            {report ? <span className={conf.tone}>{conf.text}</span> : <span className="badge">no result yet</span>}
          </div>
          <div className="panel-body">
            {submitting ? (
              <LoadingState label="Running diagnosis..." />
            ) : !report ? (
              <EmptyState title="No diagnosis yet" detail="Submit an error/log on the left to generate a diagnosis report." />
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <div className="card" style={{ boxShadow: "none", background: "rgba(255,255,255,.02)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", flexWrap: "wrap", marginBottom: 10 }}>
                    <div>
                      <div className="stat-label">Likely cause</div>
                      <div style={{ fontSize: 18, fontWeight: 700, lineHeight: 1.35, color: "var(--text)" }}>{report.likely_cause}</div>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <div className="mono" style={{ fontSize: 12, color: "var(--text-muted)" }}>Report #{report.id}</div>
                      <div style={{ fontSize: 12, color: "var(--text-soft)", marginTop: 4 }}>{fmt(report.created_at)}</div>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <span className={conf.tone}>{conf.text}</span>
                    <span className="badge info">{report.diagnosis_source}</span>
                    <span className="badge">project #{report.project_id}</span>
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".5px" }}>Evidence</div>
                  {report.evidence.length === 0 ? (
                    <div className="empty" style={{ padding: 14 }}>No evidence returned.</div>
                  ) : (
                    <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 8 }}>
                      {report.evidence.map((item, i) => (
                        <li key={i} style={{ fontSize: 13, color: "var(--text)", lineHeight: 1.55 }}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="form-grid">
                  <div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".5px" }}>Affected files</div>
                    {report.affected_files.length === 0 ? (
                      <div className="empty" style={{ padding: 14 }}>No affected files returned.</div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        {report.affected_files.map((f, i) => (
                          <div key={i} className="pill" style={{ display: "inline-flex", width: "fit-content", maxWidth: "100%", overflowWrap: "anywhere" }}>{f}</div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".5px" }}>Suggested action</div>
                    {report.suggested_action ? (
                      <div className="card" style={{ boxShadow: "none", padding: 14, borderColor: "rgba(110,231,183,.2)", background: "rgba(110,231,183,.05)" }}>
                        <div style={{ fontSize: 13, color: "#d8fff0", lineHeight: 1.6 }}>{report.suggested_action}</div>
                      </div>
                    ) : (
                      <div className="empty" style={{ padding: 14 }}>No suggested action returned.</div>
                    )}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".5px" }}>Original error</div>
                  <pre className="pre">{report.error_message}</pre>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
