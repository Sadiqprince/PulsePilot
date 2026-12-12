import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { useAutoRefresh } from "../hooks/useAutoRefresh";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { LoadingState } from "../components/LoadingState";
import type { CodingSession, DecisionRecord, ErrorSummary, FeatureItem, FixRecord, HandoffSummary, Project } from "../types/api";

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
  const [features, setFeatures] = useState<FeatureItem[]>([]);
  const [decisions, setDecisions] = useState<DecisionRecord[]>([]);
  const [reports, setReports] = useState<ErrorSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [fixDesc, setFixDesc] = useState("");
  const [fixReportId, setFixReportId] = useState<string>("");
  const [savingFix, setSavingFix] = useState(false);
  const [busyFixId, setBusyFixId] = useState<number | null>(null);

  const [featName, setFeatName] = useState("");
  const [featDesc, setFeatDesc] = useState("");
  const [featStatus, setFeatStatus] = useState<"planned" | "in_progress" | "done">("planned");
  const [savingFeat, setSavingFeat] = useState(false);
  const [busyFeatId, setBusyFeatId] = useState<number | null>(null);

  const [filePath, setFilePath] = useState("");
  const [fileChangeType, setFileChangeType] = useState<"modified" | "added" | "deleted">("modified");
  const [fileFeatureId, setFileFeatureId] = useState<string>("");
  const [fileSummary, setFileSummary] = useState("");
  const [savingFile, setSavingFile] = useState(false);
  const [savedFileMsg, setSavedFileMsg] = useState<string | null>(null);

  const [decTitle, setDecTitle] = useState("");
  const [decRationale, setDecRationale] = useState("");
  const [decAlts, setDecAlts] = useState("");
  const [savingDec, setSavingDec] = useState(false);

  const [sessionTitle, setSessionTitle] = useState("");
  const [sessionSummary, setSessionSummary] = useState("");
  const [sessionTranscript, setSessionTranscript] = useState("");
  const [savingSession, setSavingSession] = useState(false);

  const [handoff, setHandoff] = useState<HandoffSummary | null>(null);
  const [cortex, setCortex] = useState<{
    total_nodes: number;
    total_edges: number;
    applied_fixes: number;
    pending_fixes: number;
    completed_features: number;
    diagnosed_errors: number;
  } | null>(null);
  const [loadingHandoff, setLoadingHandoff] = useState(false);
  const [copiedHandoff, setCopiedHandoff] = useState(false);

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
        const [f, s, r, feat, dec, cv] = await Promise.all([
          api.getFixes(projectId),
          api.getSessions(projectId),
          api.getErrors(projectId),
          api.getFeatures(projectId),
          api.getDecisions(projectId),
          api.getCortexViz(projectId).catch(() => null),
        ]);
        if (cancelled) return;
        setFixes(f);
        setSessions(s);
        setReports(r);
        setFeatures(feat);
        setDecisions(dec);
        setCortex(cv ? cv.consolidation : null);
        loadedProjectRef.current = projectId;
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load project memory.");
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

  const handleAddFeature = async (e: FormEvent) => {
    e.preventDefault();
    if (!projectId || !featName.trim()) return;
    setSavingFeat(true);
    setActionError(null);
    try {
      await api.createFeature({
        project_id: projectId,
        name: featName.trim(),
        description: featDesc.trim() || null,
        status: featStatus,
      });
      setFeatName("");
      setFeatDesc("");
      setFeatStatus("planned");
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to add feature.");
    } finally {
      setSavingFeat(false);
    }
  };

  const handleFeatureStatus = async (featureId: number, status: "planned" | "in_progress" | "done") => {
    setBusyFeatId(featureId);
    setActionError(null);
    try {
      const updated = await api.updateFeature(featureId, status);
      setFeatures((prev) => prev.map((f) => (f.id === featureId ? updated : f)));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to update feature.");
    } finally {
      setBusyFeatId(null);
    }
  };

  const handleAddDecision = async (e: FormEvent) => {
    e.preventDefault();
    if (!projectId || !decTitle.trim()) return;
    setSavingDec(true);
    setActionError(null);
    try {
      await api.createDecision({
        project_id: projectId,
        title: decTitle.trim(),
        rationale: decRationale.trim() || null,
        alternatives: decAlts.trim() || null,
      });
      setDecTitle("");
      setDecRationale("");
      setDecAlts("");
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to record decision.");
    } finally {
      setSavingDec(false);
    }
  };

  const handleAddFileChange = async (e: FormEvent) => {
    e.preventDefault();
    if (!projectId || !filePath.trim()) return;
    setSavingFile(true);
    setActionError(null);
    setSavedFileMsg(null);
    try {
      const created = await api.createFileChange({
        project_id: projectId,
        file_path: filePath.trim(),
        change_type: fileChangeType,
        summary: fileSummary.trim() || null,
        feature_id: fileFeatureId ? Number(fileFeatureId) : null,
      });
      setSavedFileMsg(`Recorded ${created.file_path} (${created.change_type})`);
      setFilePath("");
      setFileSummary("");
      setFileFeatureId("");
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to record file change.");
    } finally {
      setSavingFile(false);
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

  const generateHandoff = async () => {
    if (!projectId) return;
    setLoadingHandoff(true);
    setCopiedHandoff(false);
    setActionError(null);
    try {
      const res = await api.getHandoff(projectId);
      setHandoff(res);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to generate handoff.");
    } finally {
      setLoadingHandoff(false);
    }
  };

  const copyHandoff = async () => {
    if (!handoff) return;
    await navigator.clipboard.writeText(handoff.markdown);
    setCopiedHandoff(true);
  };

  if (!project) {
    return <EmptyState title="No project selected" detail="Select or create a project to manage features, decisions, fixes, and handoff." />;
  }

  return (
    <>
      {error ? <ErrorState message={error} onRetry={() => setRefreshKey((k) => k + 1)} /> : null}
      {actionError ? <ErrorState message={actionError} /> : null}

      {/* Handoff Export Panel */}
      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Project Handoff & Export</h2>
            <p className="card-sub">Generate a Markdown summary of features, decisions, fixes, and open errors for teammates or AI agents.</p>
          </div>
          <div className="btn-row">
            <button type="button" className="btn primary" onClick={() => void generateHandoff()} disabled={loadingHandoff}>
              {loadingHandoff ? "Generating..." : "Generate Handoff (.md)"}
            </button>
            {handoff ? (
              <button type="button" className="btn" onClick={() => void copyHandoff()}>
                {copiedHandoff ? "Copied!" : "Copy Markdown"}
              </button>
            ) : null}
          </div>
        </div>
        {handoff ? (
          <div className="panel-body">
            <pre className="json-pre" style={{ maxHeight: 260, overflowY: "auto" }}>{handoff.markdown}</pre>
          </div>
        ) : null}
      </div>

      {cortex ? (
        <div className="panel" style={{ marginBottom: 16 }}>
          <div className="panel-header">
            <div>
              <h2 className="panel-title">CortexViz Consolidation</h2>
              <p className="card-sub">Read-only memory consolidation summary across all 4D layers.</p>
            </div>
            <span className="badge info">cortexviz/v1 · read-only</span>
          </div>
          <div className="panel-body">
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              <span className="badge">{cortex.total_nodes} nodes</span>
              <span className="badge">{cortex.total_edges} edges</span>
              <span className="badge ok">{cortex.completed_features} completed features</span>
              <span className="badge ok">{cortex.applied_fixes} applied fixes</span>
              <span className="badge warn">{cortex.pending_fixes} pending fixes</span>
              <span className="badge">{cortex.diagnosed_errors} diagnosed errors</span>
            </div>
          </div>
        </div>
      ) : null}

      {/* Features & Decisions Row */}
      <div className="split" style={{ marginBottom: 16 }}>
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Features Layer</h2>
              <p className="card-sub">Track planned, in-progress, and completed product features.</p>
            </div>
            <span className="badge info">{features.length} features</span>
          </div>
          <div className="panel-body">
            <form className="form" onSubmit={handleAddFeature} style={{ marginBottom: 16 }}>
              <div className="form-row">
                <div className="form-field">
                  <label htmlFor="feat-name">Feature Name *</label>
                  <input id="feat-name" className="input" value={featName} onChange={(e) => setFeatName(e.target.value)} placeholder="e.g., User Authentication" required />
                </div>
                <div className="form-field">
                  <label htmlFor="feat-status">Status</label>
                  <select id="feat-status" className="select" value={featStatus} onChange={(e) => setFeatStatus(e.target.value as "planned" | "in_progress" | "done")}>
                    <option value="planned">planned</option>
                    <option value="in_progress">in_progress</option>
                    <option value="done">done</option>
                  </select>
                </div>
              </div>
              <div className="form-field">
                <label htmlFor="feat-desc">Description</label>
                <input id="feat-desc" className="input" value={featDesc} onChange={(e) => setFeatDesc(e.target.value)} placeholder="Scope or goal" />
              </div>
              <div className="btn-row">
                <button type="submit" className="btn primary" disabled={savingFeat || !featName.trim()}>
                  {savingFeat ? "Saving..." : "+ Add Feature"}
                </button>
              </div>
            </form>

            {loading ? <LoadingState label="Loading features..." /> : features.length === 0 ? (
              <EmptyState title="No features yet" detail="Add a feature above to populate the Features Layer in 4D Knowledge Space." />
            ) : (
              <ul className="list" style={{ border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden" }}>
                {features.map((feat) => (
                  <li key={feat.id} className="list-item" style={{ display: "block" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start" }}>
                      <div>
                        <p className="list-title">{feat.name}</p>
                        {feat.description ? <p className="list-meta">{feat.description}</p> : null}
                      </div>
                      <span className={`badge ${feat.status === "done" ? "ok" : feat.status === "in_progress" ? "info" : ""}`}>{feat.status.replace("_", " ")}</span>
                    </div>
                    <div className="btn-row" style={{ marginTop: 8 }}>
                      {(["planned", "in_progress", "done"] as const).map((st) => (
                        feat.status !== st ? (
                          <button key={st} type="button" className="btn" disabled={busyFeatId === feat.id} onClick={() => void handleFeatureStatus(feat.id, st)}>
                            Mark {st.replace("_", " ")}
                          </button>
                        ) : null
                      ))}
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
              <h2 className="panel-title">Decisions Layer</h2>
              <p className="card-sub">Record architectural choices, rationale, and rejected alternatives.</p>
            </div>
            <span className="badge info">{decisions.length} decisions</span>
          </div>
          <div className="panel-body">
            <form className="form" onSubmit={handleAddDecision} style={{ marginBottom: 16 }}>
              <div className="form-field">
                <label htmlFor="dec-title">Decision Title *</label>
                <input id="dec-title" className="input" value={decTitle} onChange={(e) => setDecTitle(e.target.value)} placeholder="e.g., Use Supabase for auth" required />
              </div>
              <div className="form-row">
                <div className="form-field">
                  <label htmlFor="dec-rat">Rationale</label>
                  <input id="dec-rat" className="input" value={decRationale} onChange={(e) => setDecRationale(e.target.value)} placeholder="Why this option?" />
                </div>
                <div className="form-field">
                  <label htmlFor="dec-alt">Alternatives Considered</label>
                  <input id="dec-alt" className="input" value={decAlts} onChange={(e) => setDecAlts(e.target.value)} placeholder="e.g., Instead of Firebase" />
                </div>
              </div>
              <div className="btn-row">
                <button type="submit" className="btn primary" disabled={savingDec || !decTitle.trim()}>
                  {savingDec ? "Saving..." : "+ Record Decision"}
                </button>
              </div>
            </form>

            {loading ? <LoadingState label="Loading decisions..." /> : decisions.length === 0 ? (
              <EmptyState title="No decisions recorded" detail="Record key technical decisions above to see them in the Decisions Layer." />
            ) : (
              <ul className="list" style={{ border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden" }}>
                {decisions.map((dec) => (
                  <li key={dec.id} className="list-item" style={{ display: "block" }}>
                    <p className="list-title">{dec.title}</p>
                    {dec.rationale ? <p className="list-meta">{dec.rationale}</p> : null}
                    <div style={{ fontSize: 11, color: "var(--text-soft)", marginTop: 4 }}>
                      {dec.alternatives ? `Alternatives: ${dec.alternatives} · ` : ""}{fmt(dec.created_at)}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* Fixes & Sessions Row */}
      <div className="split">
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

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Coding Sessions</h2>
              <p className="card-sub">Log development sessions or work notes into project memory.</p>
            </div>
            <span className="badge info">{sessions.length} sessions</span>
          </div>
          <div className="panel-body">
            <form className="form" onSubmit={handleAddSession} style={{ marginBottom: 16 }}>
              <div className="form-field">
                <label htmlFor="session-title">Session Title *</label>
                <input
                  id="session-title"
                  className="input"
                  value={sessionTitle}
                  onChange={(e) => setSessionTitle(e.target.value)}
                  placeholder="e.g., Built 4D Knowledge Space"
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
                  placeholder="What changed in this session?"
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
              <EmptyState title="No sessions logged" detail="Log a coding session above to see it in your 4D Knowledge Space." />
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

      {/* Files Layer */}
      <div className="panel" style={{ marginTop: 16 }}>
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Files Layer</h2>
            <p className="card-sub">Manually record a touched file and link it to a feature for automatic error-to-feature mapping.</p>
          </div>
          {savedFileMsg ? <span className="badge ok">{savedFileMsg}</span> : null}
        </div>
        <div className="panel-body">
          <form className="form" onSubmit={handleAddFileChange}>
            <div className="form-row">
              <div className="form-field">
                <label htmlFor="fc-path">File Path *</label>
                <input id="fc-path" className="input mono" value={filePath} onChange={(e) => setFilePath(e.target.value)} placeholder="e.g., src/checkout/stripe_webhook.py" required />
              </div>
              <div className="form-field">
                <label htmlFor="fc-type">Change Type</label>
                <select id="fc-type" className="select" value={fileChangeType} onChange={(e) => setFileChangeType(e.target.value as "modified" | "added" | "deleted")}>
                  <option value="modified">modified</option>
                  <option value="added">added</option>
                  <option value="deleted">deleted</option>
                </select>
              </div>
            </div>
            <div className="form-row">
              <div className="form-field">
                <label htmlFor="fc-feat">Linked Feature (optional)</label>
                <select id="fc-feat" className="select" value={fileFeatureId} onChange={(e) => setFileFeatureId(e.target.value)}>
                  <option value="">None</option>
                  {features.map((f) => (
                    <option key={f.id} value={String(f.id)}>{f.name} ({f.status})</option>
                  ))}
                </select>
              </div>
              <div className="form-field">
                <label htmlFor="fc-summary">Summary</label>
                <input id="fc-summary" className="input" value={fileSummary} onChange={(e) => setFileSummary(e.target.value)} placeholder="What changed in this file?" />
              </div>
            </div>
            <div className="btn-row">
              <button type="submit" className="btn primary" disabled={savingFile || !filePath.trim()}>
                {savingFile ? "Saving..." : "+ Record File Change"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}
