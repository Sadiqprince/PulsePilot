import { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { LoadingState } from "../components/LoadingState";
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
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

function shortLabel(node: GraphNode) {
  const label = node.label || node.id;
  return label.length > 34 ? label.slice(0, 32) + "…" : label;
}

type PositionedNode = GraphNode & { x: number; y: number };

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
  if (project) positioned.push({ ...project, x: centerX, y: centerY });

  const ringGap = Math.max(140, Math.min(190, (Math.min(width, height) / 2 - 70) / Math.max(1, types.length)));
  types.forEach((type, ringIndex) => {
    const items = groups.get(type) || [];
    const radius = 140 + ringIndex * ringGap;
    const angleStep = (Math.PI * 2) / Math.max(items.length, 1);
    const offset = ringIndex * 0.35;
    items.forEach((node, i) => {
      const angle = -Math.PI / 2 + offset + i * angleStep;
      const r = radius + (i % 2 === 0 ? 0 : 18);
      positioned.push({
        ...node,
        x: centerX + Math.cos(angle) * r,
        y: centerY + Math.sin(angle) * r,
      });
    });
  });

  // If no project node, place everything in a grid-ish circle.
  if (!project && positioned.length === 0 && others.length > 0) {
    const radius = Math.min(width, height) / 2 - 60;
    others.forEach((node, i) => {
      const angle = (i / Math.max(others.length, 1)) * Math.PI * 2;
      positioned.push({ ...node, x: centerX + Math.cos(angle) * radius, y: centerY + Math.sin(angle) * radius });
    });
  }
  return positioned;
}

export function GraphPage({ project }: Props) {
  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [nodeDetail, setNodeDetail] = useState<GraphNodeDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [zoom, setZoom] = useState(1);

  const projectId = project?.id ?? null;

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      setGraph(null);
      setSelectedNodeId(null);
      setNodeDetail(null);
      try {
        const data = await api.getGraph(projectId);
        if (cancelled) return;
        setGraph(data);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load graph.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [projectId]);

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
  }, [projectId, selectedNodeId]);

  const types = useMemo(() => {
    const set = new Set<string>();
    for (const n of graph?.nodes || []) set.add(n.type);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [graph]);

  const filteredNodes = useMemo(() => {
    const nodes = graph?.nodes || [];
    if (typeFilter === "all") return nodes;
    // keep project node for context when filtering
    return nodes.filter((n) => n.type === typeFilter || n.type === "project");
  }, [graph, typeFilter]);

  const filteredNodeIds = useMemo(() => new Set(filteredNodes.map((n) => n.id)), [filteredNodes]);
  const filteredEdges = useMemo(() => (graph?.edges || []).filter((e) => filteredNodeIds.has(e.source) && filteredNodeIds.has(e.target)), [graph, filteredNodeIds]);

  const size = useMemo(() => {
    const count = filteredNodes.length;
    const base = 900;
    const extra = Math.max(0, count - 20) * 18;
    const dim = Math.min(1800, base + extra);
    return { width: dim, height: Math.max(700, Math.round(dim * 0.72)) };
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

  if (!project) return <EmptyState title="No project selected" detail="Select a project to view its knowledge graph." />;
  if (loading) return <LoadingState label="Loading knowledge graph..." />;
  if (error) return <ErrorState message={error} />;
  if (!graph) return <EmptyState title="No graph data" detail="No graph response was returned for this project." />;

  return (
    <>
      <div className="grid-cards" style={{ gridTemplateColumns: "repeat(4, minmax(0,1fr))" }}>
        <div className="card"><div className="stat-label">Nodes</div><div className="stat-value">{graph.counts.nodes}</div><div className="stat-meta">Graph entities</div></div>
        <div className="card"><div className="stat-label">Edges</div><div className="stat-value">{graph.counts.edges}</div><div className="stat-meta">Relationships</div></div>
        <div className="card"><div className="stat-label">Node types</div><div className="stat-value">{types.length}</div><div className="stat-meta">In this project graph</div></div>
        <div className="card"><div className="stat-label">Relation types</div><div className="stat-value">{relationTypes.length}</div><div className="stat-meta">Relationship kinds</div></div>
      </div>

      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Knowledge Graph</h2>
            <p className="card-sub">Project #{project.id} · {project.name} · source: {graph.graph_type}</p>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <label style={{ fontSize: 12, color: "var(--text-muted)" }}>Filter</label>
            <select className="select" style={{ minWidth: 200 }} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="all">All node types</option>
              {types.map((t) => <option key={t} value={t}>{metaFor(t).label} ({(graph.nodes || []).filter(n => n.type === t).length})</option>)}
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
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
                {types.map((t) => {
                  const m = metaFor(t);
                  const count = graph.nodes.filter((n) => n.type === t).length;
                  return (
                    <button
                      key={t}
                      className="badge"
                      onClick={() => setTypeFilter((cur) => (cur === t ? "all" : t))}
                      style={{
                        cursor: "pointer",
                        borderColor: m.color + "55",
                        color: m.color,
                        background: typeFilter === t ? m.bg : "rgba(255,255,255,.02)",
                        boxShadow: typeFilter === t ? `inset 0 0 0 1px ${m.color}55` : undefined,
                      }}
                      title={`Show ${m.label} nodes`}
                    >
                      <span style={{ width: 8, height: 8, borderRadius: 99, background: m.color, display: "inline-block" }} />
                      {m.label} <span style={{ opacity: .75 }}>{count}</span>
                    </button>
                  );
                })}
              </div>

              <div style={{ border: "1px solid var(--border)", borderRadius: 10, background: "#0a1016", overflow: "auto", maxHeight: 720 }}>
                <svg
                  width={Math.max(600, size.width * zoom)}
                  height={Math.max(420, size.height * zoom)}
                  viewBox={`0 0 ${size.width} ${size.height}`}
                  role="img"
                  aria-label="Project knowledge graph"
                  style={{ display: "block", minWidth: "100%" }}
                >
                  <defs>
                    <filter id="glow"><feDropShadow dx="0" dy="0" stdDeviation="3" floodColor="#6ee7b7" floodOpacity="0.35" /></filter>
                  </defs>
                  <g opacity={0.25}>
                    {[...Array(12)].map((_, i) => (
                      <line key={`v${i}`} x1={(i * size.width) / 12} y1={0} x2={(i * size.width) / 12} y2={size.height} stroke="#223041" strokeWidth="1" />
                    ))}
                    {[...Array(8)].map((_, i) => (
                      <line key={`h${i}`} x1={0} y1={(i * size.height) / 8} x2={size.width} y2={(i * size.height) / 8} stroke="#223041" strokeWidth="1" />
                    ))}
                  </g>

                  {filteredEdges.map((edge) => {
                    const a = posById.get(edge.source);
                    const b = posById.get(edge.target);
                    if (!a || !b) return null;
                    const active = connectedEdgeIds.has(edge.id);
                    const faded = selectedNodeId ? !active : false;
                    return (
                      <g key={edge.id} opacity={faded ? 0.15 : active ? 1 : 0.55}>
                        <line
                          x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                          stroke={active ? "#6ee7b7" : "#6b7f93"}
                          strokeWidth={active ? 2.2 : 1.1}
                        />
                      </g>
                    );
                  })}

                  {positioned.map((node) => {
                    const m = metaFor(node.type);
                    const selected = node.id === selectedNodeId;
                    const dimmed = selectedNodeId ? !(selected || connectedEdgeIds.size === 0 || [...(graph.edges || [])].some((e) => (e.source === selectedNodeId && e.target === node.id) || (e.target === selectedNodeId && e.source === node.id))) : false;
                    const isProject = node.type === "project";
                    const r = isProject ? 28 : 20;
                    return (
                      <g
                        key={node.id}
                        transform={`translate(${node.x},${node.y})`}
                        onClick={() => setSelectedNodeId((cur) => (cur === node.id ? null : node.id))}
                        style={{ cursor: "pointer" }}
                        opacity={dimmed ? 0.25 : 1}
                      >
                        {selected ? <circle r={r + 6} fill="none" stroke={m.color} strokeWidth="2" opacity="0.9" /> : null}
                        <circle r={r} fill={isProject ? "#112b26" : "#121b24"} stroke={selected ? m.color : m.color + "aa"} strokeWidth={selected ? 2.5 : 1.5} filter={selected ? "url(#glow)" : undefined} />
                        <circle r={r - 6} fill={m.bg} stroke="none" />
                        <text textAnchor="middle" dy="4" fontSize={isProject ? "11" : "10"} fill={m.color} style={{ fontFamily: "var(--mono)", fontWeight: 700 }}>
                          {node.type === "project" ? "PRJ" : node.type.split("_").slice(0, 2).map(s => s[0]?.toUpperCase() || "").join("")}
                        </text>
                        <text textAnchor="middle" dy={r + 16} fontSize="11" fill={selected ? "#e6edf3" : "#b7c5d3"} style={{ fontFamily: "var(--sans)" }}>
                          {shortLabel(node)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
              <div style={{ marginTop: 10, fontSize: 12, color: "var(--text-soft)" }}>
                Tip: click a node to inspect details and relationships. Use the type filter/legend to focus the graph.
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
              <p className="card-sub">Selected node properties (from graph response)</p>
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
                            <span style={{ color: "var(--text-soft)", fontSize: 11 }}>{direction === "out" ? "?" : "?"}</span>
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
                        <button key={n.id} className="btn" style={{ padding: "6px 10px", fontSize: 12 }} onClick={() => setSelectedNodeId(n.id)}>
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
