import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useAutoRefresh } from "../hooks/useAutoRefresh";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { LoadingState } from "../components/LoadingState";
import type { GraphNode, GraphTimelineEvent, Project } from "../types/api";

type Props = { project: Project | null };

const TYPE_META: Record<string, { label: string; color: string; bg: string }> = {
  project: { label: "Project", color: "#7dd3fc", bg: "rgba(125,211,252,.14)" },
  coding_session: { label: "Coding session", color: "#a78bfa", bg: "rgba(167,139,250,.14)" },
  diagnostic_report: { label: "Diagnostic report", color: "#fb7185", bg: "rgba(251,113,133,.14)" },
  file_change: { label: "File change", color: "#fbbf24", bg: "rgba(251,191,36,.14)" },
  fix: { label: "Fix", color: "#34d399", bg: "rgba(52,211,153,.14)" },
  repository: { label: "Repository", color: "#60a5fa", bg: "rgba(96,165,250,.14)" },
  git_scan: { label: "Git scan", color: "#22d3ee", bg: "rgba(34,211,238,.14)" },
  commit: { label: "Commit", color: "#94a3b8", bg: "rgba(148,163,184,.14)" },
  agentplay_session: { label: "AgentPlay session", color: "#f472b6", bg: "rgba(244,114,182,.14)" },
  agentplay_event: { label: "AgentPlay event", color: "#e879f9", bg: "rgba(232,121,249,.12)" },
  agentplay_file: { label: "AgentPlay file", color: "#c084fc", bg: "rgba(192,132,252,.12)" },
};

function metaFor(type: string) {
  return TYPE_META[type] || { label: type.replace(/_/g, " "), color: "#9aa8b7", bg: "rgba(154,168,183,.12)" };
}

function fmt(value: string | null | undefined) {
  if (!value) return "-";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

function asText(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try { return JSON.stringify(value); } catch { return ""; }
}

function summarizeNode(node: GraphNode): string {
  const p = node.properties || {};
  const candidates = [p.summary, p.description, p.error_message, p.likely_cause, p.file_path, p.head_commit, p.outcome, p.source];
  for (const c of candidates) {
    const t = asText(c).trim();
    if (t) return t.length > 140 ? t.slice(0, 138) + "…" : t;
  }
  return "";
}

export function TimelinePage({ project }: Props) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [events, setEvents] = useState<GraphTimelineEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const { enabled: autoRefresh, setEnabled: setAutoRefresh, tick, refreshNow } = useAutoRefresh(15000, true);

  const [typeFilter, setTypeFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");

  // Search (graph search endpoint)
  const [searchQ, setSearchQ] = useState("");
  const [searchType, setSearchType] = useState("");
  const [searchResults, setSearchResults] = useState<GraphNode[]>([]);
  const [searchCount, setSearchCount] = useState<number | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selectedResultId, setSelectedResultId] = useState<string | null>(null);

  const projectId = project?.id ?? null;
  const trimmedSearchQ = searchQ.trim();
  const loadedProjectRef = useRef<number | null>(null);

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    const isInitial = loadedProjectRef.current !== projectId;
    (async () => {
      if (isInitial) setLoading(true);
      setError(null);
      try {
        const data = await api.getGraphTimeline(projectId);
        if (cancelled) return;
        setEvents(data.events || []);
        loadedProjectRef.current = projectId;
        setLastUpdated(new Date().toISOString());
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load timeline.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [projectId, reloadKey, tick]);

  // Debounced auto-search when user types (uses real /search endpoint)
  useEffect(() => {
    if (!projectId || !trimmedSearchQ) return;
    let cancelled = false;
    const handle = window.setTimeout(async () => {
      setSearchLoading(true);
      setSearchError(null);
      try {
        const data = await api.searchGraph(projectId, trimmedSearchQ, searchType.trim() || undefined);
        if (cancelled) return;
        setSearchResults(data.results || []);
        setSearchCount(data.count);
        setSelectedResultId((prev) => (prev && data.results.some((r) => r.id === prev) ? prev : data.results[0]?.id ?? null));
      } catch (e) {
        if (!cancelled) {
          setSearchError(e instanceof Error ? e.message : "Search failed.");
          setSearchResults([]);
          setSearchCount(null);
        }
      } finally {
        if (!cancelled) setSearchLoading(false);
      }
    }, 300);
    return () => { cancelled = true; window.clearTimeout(handle); };
  }, [projectId, trimmedSearchQ, searchType]);

  const types = useMemo(() => [...new Set(events.map((e) => e.type))].sort((a, b) => a.localeCompare(b)), [events]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let items = events.filter((e) => (typeFilter === "all" ? true : e.type === typeFilter));
    if (q) {
      items = items.filter((e) => {
        const hay = `${e.title} ${e.type} ${e.id} ${JSON.stringify(e.properties || {})}`.toLowerCase();
        return hay.includes(q);
      });
    }
    items = [...items].sort((a, b) => {
      const ta = a.timestamp ? new Date(a.timestamp).getTime() : NaN;
      const tb = b.timestamp ? new Date(b.timestamp).getTime() : NaN;
      const aValid = Number.isFinite(ta);
      const bValid = Number.isFinite(tb);
      if (!aValid && !bValid) return 0;
      if (!aValid) return 1;
      if (!bValid) return -1;
      return sort === "newest" ? tb - ta : ta - tb;
    });
    return items;
  }, [events, typeFilter, query, sort]);

  const visibleSearchResults = trimmedSearchQ ? searchResults : [];
  const visibleSearchCount = trimmedSearchQ ? searchCount : null;
  const visibleSearchError = trimmedSearchQ ? searchError : null;
  const visibleSearchLoading = trimmedSearchQ ? searchLoading : false;
  const selectedResult = useMemo(() => {
    if (!trimmedSearchQ) return null;
    return searchResults.find((n) => n.id === selectedResultId) || null;
  }, [trimmedSearchQ, searchResults, selectedResultId]);

  if (!project) return <EmptyState title="No project selected" detail="Select a project to view timeline and search." />;

  return (
    <>
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Search project memory</h2>
            <p className="card-sub">Search graph nodes via GET /api/graph/{`{project_id}`}/search</p>
          </div>
          {visibleSearchCount != null ? <span className="badge">{visibleSearchCount} matches</span> : <span className="badge">live search</span>}
        </div>
        <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) 220px", gap: 12 }}>
            <div className="form-field">
              <label htmlFor="graph-search">Search</label>
              <input id="graph-search" className="input" placeholder="Search errors, files, commits, sessions, fixes..." value={searchQ} onChange={(e) => { setSearchQ(e.target.value); if (e.target.value.trim()) setSearchLoading(true); }} />
              <div className="help">Uses the backend graph search endpoint. Results update as you type.</div>
            </div>
            <div className="form-field">
              <label htmlFor="search-type">Node type (optional)</label>
              <select id="search-type" className="select" style={{ minWidth: 0, width: "100%" }} value={searchType} onChange={(e) => { setSearchType(e.target.value); if (searchQ.trim()) setSearchLoading(true); }}>
                <option value="">All types</option>
                {["project","coding_session","diagnostic_report","file_change","fix","repository","git_scan","commit","agentplay_session","agentplay_event","agentplay_file"].map((t) => (
                  <option key={t} value={t}>{metaFor(t).label}</option>
                ))}
              </select>
            </div>
          </div>

          {visibleSearchError ? <ErrorState message={visibleSearchError} /> : null}
          {!trimmedSearchQ ? (
            <EmptyState title="Search the knowledge graph" detail="Type a query to find matching nodes across project memory (diagnoses, files, commits, sessions, fixes, and more)." />
          ) : visibleSearchLoading ? (
            <LoadingState label="Searching..." />
          ) : visibleSearchResults.length === 0 ? (
            <EmptyState title="No matches found" detail="Try a different query or node type filter." />
          ) : (
            <div className="split">
              <div style={{ border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden", background: "rgba(255,255,255,.01)" }}>
                <ul className="list">
                  {visibleSearchResults.slice(0, 30).map((node) => {
                    const m = metaFor(node.type);
                    const selected = node.id === selectedResultId;
                    const summary = summarizeNode(node);
                    return (
                      <li key={node.id} className="list-item" onClick={() => { setSelectedResultId(node.id); const next = new URLSearchParams(searchParams); next.set('node', node.id); if (node.type === 'diagnostic_report' && typeof node.properties?.report_id === 'number') next.set('report', String(node.properties.report_id)); else next.delete('report'); setSearchParams(next,{replace:true}); }} style={{ cursor: "pointer", background: selected ? "rgba(110,231,183,.06)" : undefined }}>
                        <div style={{ minWidth: 0 }}>
                          <p className="list-title" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                            <span style={{ width: 8, height: 8, borderRadius: 99, background: m.color, display: "inline-block", flex: "0 0 auto" }} />
                            <span>{node.label}</span>
                          </p>
                          <p className="list-meta">{summary || <span className="mono">{node.id}</span>}</p>
                        </div>
                        <div style={{ textAlign: "right", display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-end" }}>
                          <span className="badge" style={{ color: m.color, borderColor: m.color + "55", background: m.bg }}>{m.label}</span>
                          <span className="list-right">{fmt(node.timestamp)}</span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="panel" style={{ boxShadow: "none" }}>
                <div className="panel-header">
                  <div>
                    <h3 className="panel-title" style={{ fontSize: 13 }}>Selected result</h3>
                    <p className="card-sub">Node details from search response</p>
                  </div>
                  {selectedResult ? <span className="badge info mono">{selectedResult.type}</span> : null}
                </div>
                <div className="panel-body">
                  {!selectedResult ? (
                    <EmptyState title="No result selected" detail="Select a search result to inspect its properties." />
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                      <div className="kv">
                        <div className="kv-k">ID</div><div className="kv-v mono">{selectedResult.id}</div>
                        <div className="kv-k">Type</div><div className="kv-v"><span className="badge" style={{ color: metaFor(selectedResult.type).color, borderColor: metaFor(selectedResult.type).color + "55", background: metaFor(selectedResult.type).bg }}>{metaFor(selectedResult.type).label}</span></div>
                        <div className="kv-k">Label</div><div className="kv-v">{selectedResult.label}</div>
                        <div className="kv-k">Timestamp</div><div className="kv-v mono">{fmt(selectedResult.timestamp)}</div>
                      </div>
                      <div className="btn-row">
                        <button className="btn" onClick={() => navigate(`/graph?project=${project.id}&node=${encodeURIComponent(selectedResult.id)}`)}>Open in Graph</button>
                        {selectedResult.type === "diagnostic_report" && typeof selectedResult.properties?.report_id === "number" ? (
                          <button className="btn" onClick={() => navigate(`/diagnosis?project=${project.id}&report=${encodeURIComponent(String(selectedResult.properties.report_id))}`)}>Open report</button>
                        ) : null}
                      </div>
                      <div>
                        <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8, fontWeight: 600 }}>Properties</div>
                        <pre className="pre">{JSON.stringify(selectedResult.properties || {}, null, 2)}</pre>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Timeline</h2>
            <p className="card-sub">Chronological graph activity from GET /api/graph/{`{project_id}`}/timeline</p>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span className="badge">{filtered.length} shown</span>
            <label className="badge" style={{ display: "inline-flex", gap: 6, alignItems: "center", cursor: "pointer" }}><input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} /> auto</label>
            <span className="badge mono">{lastUpdated ? `updated ${new Date(lastUpdated).toLocaleTimeString()}` : "not loaded"}</span>
            <button className="btn" onClick={refreshNow} disabled={loading}>{loading ? "Refreshing..." : "Refresh"}</button>
          </div>
        </div>
        <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) 220px 180px", gap: 12 }}>
            <div className="form-field">
              <label htmlFor="timeline-filter">Filter events</label>
              <input id="timeline-filter" className="input" placeholder="Filter by title, type, or property..." value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
            <div className="form-field">
              <label htmlFor="timeline-type">Event type</label>
              <select id="timeline-type" className="select" style={{ minWidth: 0, width: "100%" }} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                <option value="all">All types</option>
                {types.map((t) => <option key={t} value={t}>{metaFor(t).label}</option>)}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="timeline-sort">Order</label>
              <select id="timeline-sort" className="select" style={{ minWidth: 0, width: "100%" }} value={sort} onChange={(e) => setSort(e.target.value as "newest" | "oldest")}>
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
              </select>
            </div>
          </div>

          {loading ? <LoadingState label="Loading timeline..." /> : error ? <ErrorState message={error} onRetry={() => setReloadKey((k) => k + 1)} /> : events.length === 0 ? (
            <EmptyState title="No timeline events yet" detail="Timeline events appear as the project records sessions, diagnoses, repository scans, and other activity." />
          ) : filtered.length === 0 ? (
            <EmptyState title="No events match filters" detail="Clear the filter text or choose a different event type." />
          ) : (
            <div style={{ position: "relative", paddingLeft: 18 }}>
              <div style={{ position: "absolute", left: 6, top: 4, bottom: 4, width: 2, background: "linear-gradient(180deg, rgba(110,231,183,.55), rgba(52,86,120,.2))", borderRadius: 2 }} />
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 12 }}>
                {filtered.map((ev) => {
                  const m = metaFor(ev.type);
                  return (
                    <li key={`${ev.type}-${ev.id}-${ev.timestamp || "na"}`} style={{ position: "relative" }}>
                      <span style={{ position: "absolute", left: -18, top: 18, width: 12, height: 12, borderRadius: 99, background: m.color, boxShadow: `0 0 0 4px ${m.bg}` }} />
                      <div className="card" style={{ padding: 14, boxShadow: "none" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", flexWrap: "wrap" }}>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
                              <span className="badge" style={{ color: m.color, borderColor: m.color + "55", background: m.bg }}>{m.label}</span>
                              <span className="mono" style={{ fontSize: 11, color: "var(--text-soft)" }}>{ev.id}</span>
                            </div>
                            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)", marginBottom: 4, wordBreak: "break-word" }}>{ev.title}</div>
                            <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{fmt(ev.timestamp)}</div>
                          </div>
                        </div>
                        {ev.properties && Object.keys(ev.properties).length > 0 ? (
                          <details style={{ marginTop: 10 }}>
                            <summary style={{ cursor: "pointer", fontSize: 12, color: "var(--text-muted)", fontWeight: 600 }}>Properties</summary>
                            <pre className="pre" style={{ marginTop: 8 }}>{JSON.stringify(ev.properties, null, 2)}</pre>
                          </details>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
