import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { LoadingState } from "../components/LoadingState";
import { useAutoRefresh } from "../hooks/useAutoRefresh";
import type { GraphEdge, GraphNode, GraphNodeDetail, GraphResponse, Project } from "../types/api";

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

function shortLabel(node: GraphNode) {
  const label = node.label || node.id;
  return label.length > 34 ? label.slice(0, 32) + "…" : label;
}

type PositionedNode = GraphNode & { x: number; y: number; depth: number };

function layoutNodes(nodes: GraphNode[], width: number, height: number): PositionedNode[] {
  const centerX = width / 2;
  const centerY = height / 2;
  const project = nodes.find((n) => n.type === "project");
  const others = nodes.filter((n) => n.type !== "project");
  const groups = new Map<string, GraphNode[]>();
  for (const n of others) {
    const arr = groups.get(n.type) || [];
    arr.push(n);
    groups.set(n.type, arr);
  }
  const typeOrder = [
    "repository", "git_scan", "commit", "coding_session", "diagnostic_report", "fix",
    "file_change", "agentplay_session", "agentplay_event", "agentplay_file",
  ];
  const types = [...groups.keys()].sort((a, b) => {
    const ia = typeOrder.indexOf(a); const ib = typeOrder.indexOf(b);
    return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib) || a.localeCompare(b);
  });

  const positioned: PositionedNode[] = [];
  if (project) positioned.push({ ...project, x: centerX, y: centerY, depth: 0 });

  const ringGap = Math.max(140, Math.min(190, (Math.min(width, height) / 2 - 70) / Math.max(1, types.length)));
  types.forEach((type, ringIndex) => {
    const items = groups.get(type) || [];
    const radius = 140 + ringIndex * ringGap;
    const angleStep = (Math.PI * 2) / Math.max(items.length, 1);
    const offset = ringIndex * 0.35;
    items.forEach((node, i) => {
      const angle = -Math.PI / 2 + offset + i * angleStep;
      const r = radius + (i % 2 === 0 ? 0 : 18);
      const depthScale = 1 - ringIndex * 0.03;
      positioned.push({
        ...node,
        x: centerX + Math.cos(angle) * r,
        y: centerY + Math.sin(angle) * r * 0.82 * depthScale + ringIndex * 6,
        depth: ringIndex + 1,
      });
    });
  });

  if (!project && positioned.length === 0 && others.length > 0) {
    const radius = Math.min(width, height) / 2 - 60;
    others.forEach((node, i) => {
      const angle = (i / Math.max(others.length, 1)) * Math.PI * 2;
      positioned.push({ ...node, x: centerX + Math.cos(angle) * radius, y: centerY + Math.sin(angle) * radius * 0.82, depth: 1 });
    });
  }
  return positioned;
}

export function GraphPage({ project }: Props) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [nodeDetail, setNodeDetail] = useState<GraphNodeDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [zoom, setZoom] = useState(1);
  const [timeIndex, setTimeIndex] = useState(100);
  const [refreshKey, setRefreshKey] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const previousProjectId = useRef<number | null>(null);
  const { enabled: autoRefresh, setEnabled: setAutoRefresh, tick, refreshNow } = useAutoRefresh(15000, true);

  useEffect(() => {
    const nodeFromUrl = searchParams.get("node");
    if (nodeFromUrl && nodeFromUrl !== selectedNodeId) setSelectedNodeId(nodeFromUrl); // eslint-disable-line react-hooks/set-state-in-effect
  }, [searchParams, selectedNodeId]);

  const selectNode = (nodeId: string | null) => {
    setSelectedNodeId(nodeId);
    const next = new URLSearchParams(searchParams);
    if (nodeId) next.set("node", nodeId); else next.delete("node");
    setSearchParams(next, { replace: true });
  };

  const projectId = project?.id ?? null;

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    (async () => {
      const projectChanged = previousProjectId.current !== projectId;
      previousProjectId.current = projectId;
      setLoading(true);
      setError(null);
      if (projectChanged) {
        setGraph(null);
        setSelectedNodeId(null);
        const next = new URLSearchParams(searchParams);
        next.delete("node");
        setSearchParams(next, { replace: true });
        setNodeDetail(null);
      }
      try {
        const data = await api.getGraph(projectId);
        if (cancelled) return;
        setGraph(data);
        setLastUpdated(new Date().toISOString());
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load graph.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [projectId, refreshKey, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!projectId || !selectedNodeId) return;
    let cancelled = false;
    (async () => {
      setDetailLoading(true);
      setDetailError(null);
      try {
        const data = await api.getGraphNode(projectId, selectedNodeId);
        if (cancelled) return;
        setNodeDetail(data);
      } catch (e) {
        if (!cancelled) setDetailError(e instanceof Error ? e.message : "Failed to load node details.");
      } finally {
        if (!cancelled) setDetailLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [projectId, selectedNodeId, tick]);

  const timePoints = useMemo(() => {
    const vals = (graph?.nodes || [])
      .map((n) => n.timestamp)
      .filter((t): t is string => !!t)
      .map((t) => new Date(t).getTime())
      .filter((t) => Number.isFinite(t))
      .sort((a, b) => a - b);
    return [...new Set(vals)];
  }, [graph]);

  const timeCutoff = useMemo(() => {
    if (timePoints.length === 0) return null;
    const idx = Math.min(timePoints.length - 1, Math.max(0, Math.round((timeIndex / 100) * (timePoints.length - 1))));
    return timePoints[idx];
  }, [timePoints, timeIndex]);

  const timedNodes = useMemo(() => {
    const nodes = graph?.nodes || [];
    if (timeCutoff == null) return nodes;
    return nodes.filter((n) => {
      if (!n.timestamp) return true; // structural nodes remain visible
      const t = new Date(n.timestamp).getTime();
      return !Number.isFinite(t) || t <= timeCutoff;
    });
  }, [graph, timeCutoff]);

  const types = useMemo(() => {
    const set = new Set<string>();
    for (const n of timedNodes) set.add(n.type);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [timedNodes]);

  const filteredNodes = useMemo(() => {
    if (typeFilter === "all") return timedNodes;
    return timedNodes.filter((n) => n.type === typeFilter || n.type === "project");
  }, [timedNodes, typeFilter]);

  const filteredNodeIds = useMemo(() => new Set(filteredNodes.map((n) => n.id)), [filteredNodes]);
  const filteredEdges = useMemo(() => (graph?.edges || []).filter((e) => filteredNodeIds.has(e.source) && filteredNodeIds.has(e.target)), [graph, filteredNodeIds]);

  const size = useMemo(() => {
    const count = filteredNodes.length;
    const base = 980;
    const extra = Math.max(0, count - 20) * 18;
    const dim = Math.min(1900, base + extra);
    return { width: dim, height: Math.max(720, Math.round(dim * 0.68)) };
  }, [filteredNodes.length]);

  const positioned = useMemo(() => layoutNodes(filteredNodes, size.width, size.height), [filteredNodes, size]);
  const posById = useMemo(() => new Map(positioned.map((n) => [n.id, n])), [positioned]);

  const selectedNode = useMemo(() => (graph?.nodes || []).find((n) => n.id === selectedNodeId) || null, [graph, selectedNodeId]);
  const connectedEdgeIds = useMemo(() => {
    const set = new Set<string>();
    if (!selectedNodeId) return set;
    for (const e of graph?.edges || []) {
      if (e.source === selectedNodeId || e.target === selectedNodeId) set.add(e.id);
    }
    return set;
  }, [graph, selectedNodeId]);

  const relationTypes = useMemo(() => {
    const set = new Set<string>();
    for (const e of graph?.edges || []) set.add(e.relation);
    return [...set].sort();
  }, [graph]);

  if (!project) return <EmptyState title="No project selected" detail="Select a project to view its 4D knowledge graph." />;
  if (loading && !graph) return <LoadingState label="Loading knowledge graph..." />;
  if (!graph && error) return <ErrorState message={error} onRetry={() => { refreshNow(); setRefreshKey((k) => k + 1); }} />;
  if (!graph) return <EmptyState title="No graph data" detail="No graph response was returned for this project." />;

  return (
    <>
      {error ? <ErrorState message={error} onRetry={() => { refreshNow(); setRefreshKey((k) => k + 1); }} /> : null}
      <div className="grid-cards" style={{ gridTemplateColumns: "repeat(4, minmax(0,1fr))" }}>
        <div className="card"><div className="stat-label">D1 · Structure</div><div className="stat-value">{filteredNodes.length}</div><div className="stat-meta">{graph.counts.nodes} total nodes in project graph</div></div>
        <div className="card"><div className="stat-label">D2 · Relations</div><div className="stat-value">{filteredEdges.length}</div><div className="stat-meta">{graph.counts.edges} total edges / {relationTypes.length} relation types</div></div>
        <div className="card"><div className="stat-label">D3 · State</div><div className="stat-value">{types.length}</div><div className="stat-meta">Visible node types in current view</div></div>
        <div className="card"><div className="stat-label">D4 · Time</div><div className="stat-value">{timePoints.length}</div><div className="stat-meta">{timeCutoff ? `Showing up to ${new Date(timeCutoff).toLocaleDateString()}` : "No timestamps on nodes"}</div></div>
      </div>

      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">4D Knowledge Graph</h2>
            <p className="card-sub">Project #{project.id} · {project.name} · structure + relations + state + time (source: {graph.graph_type}){lastUpdated ? ` · Updated ${new Date(lastUpdated).toLocaleTimeString()}` : ""}</p>
          </div>
          <div className="canvas-toolbar">
            <label className="badge" style={{ display: "inline-flex", gap: 6, alignItems: "center", cursor: "pointer" }}><input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} /> auto</label>
            <button className="btn" onClick={() => { refreshNow(); setRefreshKey((k) => k + 1); }} disabled={loading}>{loading ? "Refreshing..." : "Refresh"}</button>
            <label style={{ fontSize: 12, color: "var(--text-muted)" }}>Filter</label>
            <select className="select" style={{ minWidth: 200 }} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="all">All node types</option>
              {types.map((t) => <option key={t} value={t}>{metaFor(t).label} ({timedNodes.filter(n => n.type === t).length})</option>)}
            </select>
            <button className="btn" onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.1).toFixed(2)))}>-</button>
            <span className="mono" style={{ fontSize: 12, color: "var(--text-muted)", minWidth: 42, textAlign: "center" }}>{Math.round(zoom * 100)}%</span>
            <button className="btn" onClick={() => setZoom((z) => Math.min(1.6, +(z + 0.1).toFixed(2)))}>+</button>
          </div>
        </div>
        <div className="panel-body">
          {graph.nodes.length === 0 ? (
            <EmptyState title="No graph nodes yet" detail="As the project collects sessions, diagnoses, repositories, and scans, graph nodes will appear here." />
          ) : (
            <>
              <div className="timebar" style={{ marginTop: 0, marginBottom: 14 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", marginBottom: 8 }}>
                  <div style={{ fontSize: 12, fontWeight: 650, color: "var(--text)" }}>D4 Time dimension</div>
                  <span className="badge">{timeCutoff ? `Up to ${new Date(timeCutoff).toLocaleString()}` : "No timestamped nodes"}</span>
                </div>
                <div className="timebar-row">
                  <span style={{ fontSize: 11, color: "var(--text-soft)" }}>past</span>
                  <input type="range" min={0} max={100} value={timePoints.length === 0 ? 100 : timeIndex} onChange={(e) => setTimeIndex(Number(e.target.value))} disabled={timePoints.length === 0} aria-label="Graph time scrubber" />
                  <span style={{ fontSize: 11, color: "var(--text-soft)" }}>now</span>
                </div>
                <div className="timebar-meta">
                  <span>{timePoints.length > 0 ? new Date(timePoints[0]).toLocaleDateString() : "-"}</span>
                  <span>{timePoints.length > 0 ? `${Math.max(1, Math.round((timeIndex / 100) * timePoints.length))}/${timePoints.length} time points · undated structural nodes stay visible` : "Timestamped graph nodes will enable time replay"}</span>
                  <span>{timePoints.length > 0 ? new Date(timePoints[timePoints.length - 1]).toLocaleDateString() : "-"}</span>
                </div>
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
                {types.map((t) => {
                  const m = metaFor(t);
                  const count = timedNodes.filter((n) => n.type === t).length;
                  return (
                    <button
                      key={t}
                      className="badge"
                      onClick={() => setTypeFilter((cur) => (cur === t ? "all" : t))}
                      style={{ cursor: "pointer", borderColor: m.color + "55", color: m.color, background: typeFilter === t ? m.bg : "rgba(255,255,255,.02)", boxShadow: typeFilter === t ? `inset 0 0 0 1px ${m.color}55` : undefined }}
                      title={`Show ${m.label} nodes`}
                    >
                      <span style={{ width: 8, height: 8, borderRadius: 99, background: m.color, display: "inline-block" }} />
                      {m.label} <span style={{ opacity: .75 }}>{count}</span>
                    </button>
                  );
                })}
              </div>

              <div className="canvas-wrap" style={{ maxHeight: 760 }}>
                <svg
                  width={Math.max(700, size.width * zoom)}
                  height={Math.max(460, size.height * zoom)}
                  viewBox={`0 0 ${size.width} ${size.height}`}
                  role="img"
                  aria-label="Project knowledge graph"
                  style={{ display: "block", minWidth: "100%" }}
                >
                  <defs>
                    <filter id="glow"><feDropShadow dx="0" dy="0" stdDeviation="4" floodColor="#5eead4" floodOpacity="0.35" /></filter>
                    <radialGradient id="bgGlow" cx="50%" cy="45%" r="50%">
                      <stop offset="0%" stopColor="rgba(96,165,250,.18)" />
                      <stop offset="100%" stopColor="rgba(96,165,250,0)" />
                    </radialGradient>
                  </defs>
                  <rect x="0" y="0" width={size.width} height={size.height} fill="transparent" />
                  <ellipse cx={size.width / 2} cy={size.height / 2} rx={Math.min(size.width, size.height) * 0.38} ry={Math.min(size.width, size.height) * 0.24} fill="url(#bgGlow)" />
                  <g opacity={0.22} stroke="#2a3f55" strokeWidth="1">
                    {[0.18, 0.3, 0.42, 0.54].map((p) => (
                      <ellipse key={p} cx={size.width / 2} cy={size.height / 2} rx={size.width * p} ry={size.height * p * 0.72} fill="none" />
                    ))}
                    <line x1={size.width / 2} y1={20} x2={size.width / 2} y2={size.height - 20} />
                    <line x1={40} y1={size.height / 2} x2={size.width - 40} y2={size.height / 2} />
                  </g>

                  {filteredEdges.map((edge) => {
                    const a = posById.get(edge.source);
                    const b = posById.get(edge.target);
                    if (!a || !b) return null;
                    const active = connectedEdgeIds.has(edge.id);
                    const faded = selectedNodeId ? !active : false;
                    return (
                      <g key={edge.id} opacity={faded ? 0.12 : active ? 1 : 0.45}>
                        <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={active ? "#5eead4" : "#7693ad"} strokeWidth={active ? 2.2 : 1.1} />
                      </g>
                    );
                  })}

                  {positioned.map((node) => {
                    const m = metaFor(node.type);
                    const selected = node.id === selectedNodeId;
                    const isNeighbor = !!selectedNodeId && [...(graph.edges || [])].some((e) => (e.source === selectedNodeId && e.target === node.id) || (e.target === selectedNodeId && e.source === node.id));
                    const dimmed = selectedNodeId ? !(selected || isNeighbor) : false;
                    const isProject = node.type === "project";
                    const r = isProject ? 30 : Math.max(16, 22 - node.depth * 0.8);
                    return (
                      <g key={node.id} transform={`translate(${node.x},${node.y})`} onClick={() => setSelectedNodeId((cur) => (cur === node.id ? null : node.id))} style={{ cursor: "pointer" }} opacity={dimmed ? 0.2 : 1}>
                        {selected ? <circle r={r + 7} fill="none" stroke={m.color} strokeWidth="2" opacity="0.95" /> : null}
                        <circle r={r} fill={isProject ? "#112d34" : "#111a24"} stroke={selected ? m.color : m.color + "aa"} strokeWidth={selected ? 2.4 : 1.4} filter={selected ? "url(#glow)" : undefined} />
                        <circle r={r - 6} fill={m.bg} stroke="none" />
                        <text textAnchor="middle" dy="4" fontSize={isProject ? "10" : "9"} fill={m.color} style={{ fontFamily: "var(--mono)", fontWeight: 700 }}>
                          {node.type === "project" ? "CORE" : node.type.split("_").slice(0, 2).map(s => s[0]?.toUpperCase() || "").join("")}
                        </text>
                        <text textAnchor="middle" dy={r + 15} fontSize="11" fill={selected ? "#eaf2f8" : "#b8c8d8"} style={{ fontFamily: "var(--sans)" }}>
                          {shortLabel(node)}
                        </text>
                      </g>

                    );

                  })}

                </svg>
              </div>
              <div style={{ marginTop: 10, fontSize: 12, color: "var(--text-soft)" }}>
                D1 structure is the spatial layout, D2 relations are edges, D3 state is node type/color + selected diagnosis context, D4 time is the scrubber. Click a node to inspect real details.
              </div>
            </>
          )}
        </div>
      </div>

      <div className="split">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Node details</h2>
              <p className="card-sub">Selected node properties (real graph response)</p>
            </div>
            {selectedNode ? <span className="badge info mono">{selectedNode.type}</span> : <span className="badge">none selected</span>}
          </div>
          <div className="panel-body">
            {!selectedNode ? (
              <EmptyState title="No node selected" detail="Click a node in the graph to inspect its details." />
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div className="kv">
                  <div className="kv-k">ID</div><div className="kv-v mono">{selectedNode.id}</div>
                  <div className="kv-k">Type</div><div className="kv-v"><span className="badge" style={{ color: metaFor(selectedNode.type).color, borderColor: metaFor(selectedNode.type).color + "55", background: metaFor(selectedNode.type).bg }}>{metaFor(selectedNode.type).label}</span></div>
                  <div className="kv-k">Label</div><div className="kv-v">{selectedNode.label}</div>
                  <div className="kv-k">Timestamp</div><div className="kv-v mono">{fmt(selectedNode.timestamp)}</div>
                </div>
                <div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8, fontWeight: 600 }}>Properties</div>
                  <pre className="pre">{JSON.stringify(selectedNode.properties || {}, null, 2)}</pre>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Relationships</h2>
              <p className="card-sub">From GET /api/graph/{`{project_id}`}/nodes/{`{node_id}`}</p>
            </div>
            {nodeDetail ? <span className="badge">{nodeDetail.relationships.length} links</span> : null}
          </div>
          <div className="panel-body">
            {!selectedNodeId ? (
              <EmptyState title="Select a node" detail="Relationships and neighbors load when a node is selected." />
            ) : detailLoading ? (
              <LoadingState label="Loading node relationships..." />
            ) : detailError ? (
              <ErrorState message={detailError} />
            ) : !nodeDetail ? (
              <EmptyState title="No details loaded" detail="Node detail response was empty." />
            ) : nodeDetail.relationships.length === 0 ? (
              <EmptyState title="No relationships" detail="This node has no connected edges in the graph response." />
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <ul className="list" style={{ border: "1px solid var(--border)", borderRadius: 8, overflow: "hidden" }}>
                  {nodeDetail.relationships.map((r: GraphEdge) => {
                    const otherId = r.source === nodeDetail.node.id ? r.target : r.source;
                    const other = nodeDetail.neighbors.find((n) => n.id === otherId);
                    const direction = r.source === nodeDetail.node.id ? "out" : "in";
                    return (
                      <li key={r.id} className="list-item" style={{ cursor: other ? "pointer" : "default" }} onClick={() => other && setSelectedNodeId(other.id)}>
                        <div style={{ minWidth: 0 }}>
                          <p className="list-title" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                            <span className="pill">{r.relation}</span>
                            <span style={{ color: "var(--text-soft)", fontSize: 11 }}>{direction === "out" ? "→" : "←"}</span>
                            <span>{other?.label || otherId}</span>
                          </p>
                          <p className="list-meta mono">{otherId}</p>
                        </div>
                        {other ? <span className="badge" style={{ color: metaFor(other.type).color, borderColor: metaFor(other.type).color + "44" }}>{metaFor(other.type).label}</span> : null}
                      </li>
                    );
                  })}
                </ul>
                {nodeDetail.neighbors.length > 0 ? (
                  <div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8, fontWeight: 600 }}>Neighbors ({nodeDetail.neighbors.length})</div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {nodeDetail.neighbors.map((n) => (
                        <button key={n.id} className="btn" style={{ padding: "6px 10px", fontSize: 12 }} onClick={() => selectNode(n.id)}>
                          <span style={{ width: 8, height: 8, borderRadius: 99, background: metaFor(n.type).color, display: "inline-block" }} />
                          <span style={{ maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{n.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}



