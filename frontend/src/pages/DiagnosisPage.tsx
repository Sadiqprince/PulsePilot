import { useEffect, useMemo, useState } from "react";
import { useAutoRefresh } from "../hooks/useAutoRefresh";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { LoadingState } from "../components/LoadingState";
import type { DiagnosisReport, ErrorSummary, Project } from "../types/api";

type Props = { project: Project | null };

function linesToArray(value: string): string[] {
  return value
    .split(/\r?\n|,/) 
    .map((s) => s.trim())
    .filter(Boolean);
}

function fmt(value: string | null | undefined) {
  if (!value) return "-";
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

function toLines(items: string[] | null | undefined): string {
  return (items || []).join("\n");
}

export function DiagnosisPage({ project }: Props) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [errorMessage, setErrorMessage] = useState("");
  const [logs, setLogs] = useState("");
  const [stackTrace, setStackTrace] = useState("");
  const [dbEvents, setDbEvents] = useState("");
  const [sourceFiles, setSourceFiles] = useState("");
  const [gitChanges, setGitChanges] = useState("");
  const [engines, setEngines] = useState<{ langgraph: boolean; groq: boolean; huggingface: boolean; jev_ai: boolean; gemini: boolean; openai: boolean } | null>(null);

  useEffect(() => {
    api.getDiagnosisEngines().then(setEngines).catch(() => null);
  }, []);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [report, setReport] = useState<DiagnosisReport | null>(null);

  const [history, setHistory] = useState<ErrorSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<number | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const { enabled: autoRefresh, setEnabled: setAutoRefresh, tick, refreshNow } = useAutoRefresh(15000, true);

  const canSubmit = useMemo(
    () => !!project && errorMessage.trim().length > 0 && !submitting,
    [project, errorMessage, submitting],
  );

  useEffect(() => {
    if (!project?.id) return;
    let cancelled = false;
    (async () => {
      setHistoryLoading(true);
      setHistoryError(null);
      setReportError(null);
      try {
        const rows = await api.getErrors(project.id);
        if (cancelled) return;
        setHistory(rows);
        setLastUpdated(new Date().toISOString());
        const urlReport = Number(searchParams.get("report"));
        setSelectedReportId((prev) => {
          if (Number.isFinite(urlReport) && urlReport > 0 && rows.some((r) => r.id === urlReport)) return urlReport;
          if (prev && rows.some((r) => r.id === prev)) return prev;
          return rows[0]?.id ?? null;
        });
      } catch (e) {
        if (!cancelled) {
          setHistoryError(e instanceof Error ? e.message : "Failed to load diagnosis history.");
          setHistory([]);
        }
      } finally {
        if (!cancelled) setHistoryLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [project?.id, historyRefreshKey, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const [features, setFeatures] = useState<Awaited<ReturnType<typeof api.getFeatures>>>([]);
  const [featureId, setFeatureId] = useState<string>("");

  useEffect(() => {
    if (!project?.id) return;
    let cancelled = false;
    api.getFeatures(project.id)
      .then((rows) => {
        if (!cancelled) {
          setFeatures(rows);
          setFeatureId("");
        }
      })
      .catch(() => {
        if (!cancelled) setFeatures([]);
      });
    return () => { cancelled = true; };
  }, [project?.id]);

  useEffect(() => {
    if (!project?.id || !selectedReportId) return;
    let cancelled = false;
    (async () => {
      setReportLoading(true);
      setReportError(null);
      try {
        const full = await api.getReport(selectedReportId);
        if (cancelled) return;
        setReport(full);
      } catch (e) {
        if (!cancelled) setReportError(e instanceof Error ? e.message : "Failed to load report.");
      } finally {
        if (!cancelled) setReportLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [project?.id, selectedReportId, tick]);

  useEffect(() => {
    if (!selectedReportId) return;
    const current = Number(searchParams.get("report"));
    if (current === selectedReportId) return;
    const next = new URLSearchParams(searchParams);
    next.set("report", String(selectedReportId));
    setSearchParams(next, { replace: true });
  }, [selectedReportId, searchParams, setSearchParams]);

  const activeReport = report && selectedReportId && report.id === selectedReportId ? report : null;

  const prefillFromReport = (r: DiagnosisReport) => {
    setErrorMessage(r.error_message || "");
    setSourceFiles(toLines(r.affected_files));
    // logs/stack/db/git aren't stored on the report schema; keep existing user input if any
    setFormError(null);
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project) return;
    if (!errorMessage.trim()) {
      setFormError("Error message is required.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      const result = await api.diagnose({
        project_id: project.id,
        feature_id: featureId ? Number(featureId) : null,
        error_message: errorMessage.trim(),
        logs: linesToArray(logs),
        stack_trace: stackTrace.trim() || null,
        database_events: linesToArray(dbEvents),
        source_files: linesToArray(sourceFiles),
        git_changes: linesToArray(gitChanges),
      });
      setReport(result);
      setSelectedReportId(result.id);
      setHistoryRefreshKey((k) => k + 1);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Diagnosis request failed.");
    } finally {
      setSubmitting(false);
    }
  };

  if (!project) {
    return <EmptyState title="No project selected" detail="Select a project to run diagnosis and view report history." />;
  }

  const conf = confidenceLabel(activeReport?.confidence ?? null);

  return (
    <>
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Run Error Diagnosis</h2>
            <p className="card-sub">LangGraph pipeline: Memory &amp; Code Snippets → Groq / HF Triage → Gemini Root-Cause Analyst.</p>
          </div>
          <div className="btn-row">
            <span className="badge ok">LangGraph Active</span>
            <span className={`badge ${engines?.groq ? "ok" : engines?.huggingface ? "ok" : "info"}`}>
              Triage: {engines?.groq ? "Groq Live" : engines?.huggingface ? "HF Zero-Shot" : "Local Rule"}
            </span>
            <span className={`badge ${engines?.gemini || engines?.openai ? "ok" : "info"}`}>
              Gemini: {engines?.gemini ? "Live" : engines?.openai ? "OpenAI" : "Heuristic"}
            </span>
          </div>
        </div>
        <div className="panel-body">
          {formError ? <ErrorState message={formError} /> : null}
          <form className="form" onSubmit={onSubmit}>
            <div className="form-field">
              <label htmlFor="diag-error">Paste error, traceback, or console output *</label>
              <textarea
                id="diag-error"
                className="textarea mono"
                style={{ minHeight: 110 }}
                value={errorMessage}
                onChange={(e) => setErrorMessage(e.target.value)}
                placeholder="Paste any error message or traceback here — PulsePilot automatically reads project memory and matching source files..."
                required
              />
            </div>

            <details>
              <summary style={{ cursor: "pointer", fontSize: 12, color: "var(--text-muted)", fontWeight: 600 }}>
                Advanced context (optional)
              </summary>
              <div className="form" style={{ marginTop: 12 }}>
                <div className="form-row">
                  <div className="form-field">
                    <label htmlFor="diag-stack">Extra stack trace</label>
                    <textarea id="diag-stack" className="textarea mono" value={stackTrace} onChange={(e) => setStackTrace(e.target.value)} placeholder="Stack trace..." />
                  </div>
                  <div className="form-field">
                    <label htmlFor="diag-logs">Log lines</label>
                    <textarea id="diag-logs" className="textarea mono" value={logs} onChange={(e) => setLogs(e.target.value)} placeholder={"error line 1\nerror line 2"} />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-field">
                    <label htmlFor="diag-db">Database events</label>
                    <textarea id="diag-db" className="textarea mono" value={dbEvents} onChange={(e) => setDbEvents(e.target.value)} placeholder={"sqlite3.OperationalError: ..."} />
                  </div>
                  <div className="form-field">
                    <label htmlFor="diag-files">Source files (comma-separated)</label>
                    <input id="diag-files" className="input mono" value={sourceFiles} onChange={(e) => setSourceFiles(e.target.value)} placeholder="app/main.py, app/routers/diagnosis.py" />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-field">
                    <label htmlFor="diag-git">Git changes (one per line)</label>
                    <input id="diag-git" className="input mono" value={gitChanges} onChange={(e) => setGitChanges(e.target.value)} placeholder="M app/main.py" />
                  </div>
                  <div className="form-field">
                    <label htmlFor="diag-feature">Related feature (optional, auto-detected if blank)</label>
                    <select id="diag-feature" className="select" value={featureId} onChange={(e) => setFeatureId(e.target.value)}>
                      <option value="">Auto-detect from affected files</option>
                      {features.map((f) => (
                        <option key={f.id} value={String(f.id)}>{f.name} ({f.status})</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            </details>

            <div className="btn-row">
              <button className="btn primary" type="submit" disabled={!canSubmit}>{submitting ? "Analyzing..." : "Diagnose Error"}</button>
              <span className="help">Project: <span className="mono">#{project.id} {project.name}</span></span>
            </div>
          </form>
        </div>
      </div>

      <div className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Diagnosis History</h2>
              <p className="card-sub">Real reports for this project (click to load full report).</p>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <span className="badge">{history.length} reports</span>
              <label className="badge" style={{ display: "inline-flex", gap: 6, alignItems: "center", cursor: "pointer" }}><input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} /> auto-refresh</label>
              <span className="badge mono">{lastUpdated ? `updated ${new Date(lastUpdated).toLocaleTimeString()}` : "not loaded"}</span>
              <button className="btn" onClick={refreshNow} disabled={historyLoading}>{historyLoading ? "Refreshing..." : "Refresh"}</button>
            </div>
          </div>
          <div className="panel-body">
            {historyError ? <ErrorState message={historyError} /> : null}
            {historyLoading ? <LoadingState label="Loading diagnosis history..." /> : null}
            {!historyLoading && !historyError && history.length === 0 ? (
              <EmptyState title="No diagnosis reports yet" detail="Run a diagnosis to create the first real report." />
            ) : null}
            {!historyLoading && history.length > 0 ? (
              <div className="list">
                {history.map((item) => (
                  <button
                    key={item.id}
                    className="list-item"
                    onClick={() => setSelectedReportId(item.id)}
                    style={{
                      textAlign: "left",
                      cursor: "pointer",
                      width: "100%",
                      borderColor: selectedReportId === item.id ? "rgba(124,156,255,.55)" : undefined,
                      background: selectedReportId === item.id ? "rgba(124,156,255,.08)" : undefined,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start" }}>
                      <div style={{ minWidth: 0 }}>
                        <p className="list-title" style={{ marginBottom: 4 }}>Report #{item.id}</p>
                        <p className="list-meta" style={{ marginBottom: 6 }}>{item.likely_cause || "No likely cause"}</p>
                        <p className="list-meta mono" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{item.error_message}</p>
                      </div>
                      <div style={{ display: "grid", gap: 6, justifyItems: "end" }}>
                        <span className={confidenceLabel(item.confidence).tone}>{confidenceLabel(item.confidence).text}</span>
                        <span className="list-meta">{fmt(item.created_at)}</span>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Diagnosis Report</h2>
              <p className="card-sub">Full report detail from the backend (evidence, affected files, suggested action).</p>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              {activeReport ? <span className={conf.tone}>{conf.text}</span> : <span className="badge">No report</span>}
              {activeReport ? <button className="btn" onClick={() => prefillFromReport(activeReport)}>Prefill form</button> : null}
            </div>
          </div>
          <div className="panel-body">
            {reportError ? <ErrorState message={reportError} /> : null}
            {reportLoading ? <LoadingState label="Loading report..." /> : null}
            {!reportLoading && !activeReport ? (
              <EmptyState title="No diagnosis report selected" detail="Select a report from history or run a new diagnosis." />
            ) : null}
            {!reportLoading && activeReport ? (
              <div style={{ display: "grid", gap: 14 }}>
                <div className="card" style={{ boxShadow: "none" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start", marginBottom: 10, flexWrap: "wrap" }}>
                    <div>
                      <div style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 4 }}>Likely cause</div>
                      <div style={{ fontSize: 16, fontWeight: 650, lineHeight: 1.35 }}>{activeReport.likely_cause || "No likely cause returned"}</div>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <div className="badge info mono">{activeReport.diagnosis_source || "unknown source"}</div>
                      <div style={{ marginTop: 8, fontSize: 12, color: "var(--text-muted)" }}>{fmt(activeReport.created_at)}</div>
                    </div>
                  </div>
                  <div className="meta" style={{ borderTop: "1px solid rgba(255,255,255,0.06)", paddingTop: 10 }}>
                    <span><span className="k">Report ID </span><span className="v mono">#{activeReport.id}</span></span>
                    <span><span className="k">Project </span><span className="v mono">#{activeReport.project_id}</span></span>
                  </div>
                </div>

                {(activeReport.what_happened || activeReport.why) ? (
                  <div className="split">
                    {activeReport.what_happened ? (
                      <div className="card" style={{ boxShadow: "none", padding: 14 }}>
                        <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 6, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".5px" }}>What happened</div>
                        <div style={{ fontSize: 13, lineHeight: 1.55 }}>{activeReport.what_happened}</div>
                      </div>
                    ) : null}
                    {activeReport.why ? (
                      <div className="card" style={{ boxShadow: "none", padding: 14 }}>
                        <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 6, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".5px" }}>Why</div>
                        <div style={{ fontSize: 13, lineHeight: 1.55 }}>{activeReport.why}</div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {activeReport.next_steps && activeReport.next_steps.length > 0 ? (
                  <div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".5px" }}>Next steps</div>
                    <ol className="list" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6 }}>
                      {activeReport.next_steps.map((step, i) => (
                        <li key={i} style={{ fontSize: 13, lineHeight: 1.5 }}>{step}</li>
                      ))}
                    </ol>
                  </div>
                ) : null}

                {activeReport.evidence_source_statuses && Object.keys(activeReport.evidence_source_statuses).length > 0 ? (
                  <div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".5px" }}>Evidence sources</div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {Object.entries(activeReport.evidence_source_statuses).map(([src, status]) => (
                        <span key={src} className="badge mono">{src}: {status}</span>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="split">
                  <div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".5px" }}>Evidence</div>
                    {activeReport.evidence.length === 0 ? <div className="empty" style={{ padding: 14 }}>No evidence items returned.</div> : (
                      <ul className="list" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 8 }}>
                        {activeReport.evidence.map((item, i) => <li key={i} style={{ color: "#d5def5", lineHeight: 1.5 }}>{item}</li>)}
                      </ul>
                    )}
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".5px" }}>Affected files</div>
                    {activeReport.affected_files.length === 0 ? <div className="empty" style={{ padding: 14 }}>No affected files returned.</div> : (
                      <div className="list">
                        {activeReport.affected_files.map((f, i) => (
                          <div key={i} className="pill" style={{ display: "inline-flex", width: "fit-content", maxWidth: "100%", overflowWrap: "anywhere" }}>{f}</div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="split">
                  <div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".5px" }}>Suggested action</div>
                    {activeReport.suggested_action ? (
                      <div className="card" style={{ boxShadow: "none", padding: 14, borderColor: "rgba(110,231,183,.2)", background: "rgba(110,231,183,.05)" }}>
                        <div style={{ fontSize: 13, color: "#d8fff0", lineHeight: 1.6 }}>{activeReport.suggested_action}</div>
                      </div>
                    ) : <div className="empty" style={{ padding: 14 }}>No suggested action returned.</div>}
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".5px" }}>Original error</div>
                    <pre className="pre">{activeReport.error_message}</pre>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}
