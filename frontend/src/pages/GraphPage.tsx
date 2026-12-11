import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useAutoRefresh } from "../hooks/useAutoRefresh";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { LoadingState } from "../components/LoadingState";
import type { GraphNode, GraphNodeDetail, GraphResponse, Project } from "../types/api";

type Props = { project: Project | null };

type LayerDef = {
  key: string;
  label: string;
  subtitle: string;
  color: string;
  types: string[];
  planeIndex: number; // 0 = top, 4 = bottom
};

const LAYERS: LayerDef[] = [
  {
    key: "features",
    label: "Features Layer",
    subtitle: "Planned & active features",
    color: "#4B49AC",
    types: ["feature"],
    planeIndex: 0,
  },
  {
    key: "decisions",
    label: "Decisions Layer",
    subtitle: "Architecture decisions & sessions",
    color: "#7978E9",
    types: ["decision", "coding_session", "agentplay_session", "agentplay_event"],
    planeIndex: 1,
  },
  {
    key: "fixes",
    label: "Fixes Layer",
    subtitle: "Suggested & applied fixes",
    color: "#16A34A",
    types: ["fix"],
    planeIndex: 2,
  },
  {
    key: "files",
    label: "Files Layer",
    subtitle: "Files, repos & commits",
    color: "#7DA0FA",
    types: ["file_change", "agentplay_file", "repository", "git_scan", "commit"],
    planeIndex: 3,
  },
  {
    key: "errors",
    label: "Errors Layer",
    subtitle: "Diagnostic reports & issues",
    color: "#F3797E",
    types: ["diagnostic_report"],
    planeIndex: 4,
  },
];

const TYPE_COLORS: Record<string, string> = {
  project: "#4B49AC",
  feature: "#4B49AC",
  decision: "#7978E9",
  coding_session: "#7DA0FA",
  agentplay_session: "#7978E9",
  agentplay_event: "#98BDFF",
  repository: "#7DA0FA",
  git_scan: "#98BDFF",
  commit: "#7DA0FA",
  fix: "#16A34A",
  file_change: "#7DA0FA",
  agentplay_file: "#98BDFF",
  diagnostic_report: "#F3797E",
};

function colorFor(type: string) {
  return TYPE_COLORS[type] || "#94a3b8";
}

function layerForType(type: string): LayerDef | null {
  return LAYERS.find((l) => l.types.includes(type)) || null;
}

function short(value: string, max = 24) {
  return value.length > max ? value.slice(0, max - 1) + "…" : value;
}

function fmt(value: string | null | undefined) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

type PositionedNode = GraphNode & {
  x: number;
  y: number;
  planeIndex: number;
  color: string;
};

const CANVAS_W = 960;
const CANVAS_H = 700;
const PLANE_CX = 520;
const PLANE_BASE_Y = 134;
const PLANE_STEP_Y = 118;
const PLANE_HALF_W = 270;
const PLANE_HALF_H = 66;

function isoProject(planeIndex: number, u: number, v: number): { x: number; y: number } {
  // u, v in [-1, 1] inside an isometric diamond plane
  const cy = PLANE_BASE_Y + planeIndex * PLANE_STEP_Y;
  const x = PLANE_CX + (u - v) * (PLANE_HALF_W * 0.56);
  const y = cy + (u + v) * (PLANE_HALF_H * 0.56);
  return { x, y };
}

function layoutIsometric(nodes: GraphNode[]): PositionedNode[] {
  const positioned: PositionedNode[] = [];
  const byLayer = new Map<number, GraphNode[]>();

  for (const n of nodes) {
    if (n.type === "project") {
      // Central Project Goal node floating between top layers
      positioned.push({
        ...n,
        x: PLANE_CX,
        y: PLANE_BASE_Y + 56,
        planeIndex: -1,
        color: colorFor("project"),
      });
      continue;
    }
    const layer = layerForType(n.type);
    const pIdx = layer ? layer.planeIndex : 1;
    const list = byLayer.get(pIdx) || [];
    list.push(n);
    byLayer.set(pIdx, list);
  }

  for (const [planeIndex, group] of byLayer.entries()) {
    const count = group.length;
    const cols = Math.max(1, Math.ceil(Math.sqrt(count * 1.4)));
    const rows = Math.max(1, Math.ceil(count / cols));
    group.forEach((node, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const u = cols === 1 ? 0 : -0.68 + (col / (cols - 1)) * 1.36;
      const v = rows === 1 ? 0 : -0.65 + (row / (rows - 1)) * 1.3;
      const { x, y } = isoProject(planeIndex, u, v);
      positioned.push({
        ...node,
        x,
        y,
        planeIndex,
        color: colorFor(node.type),
      });
    });
  }

  return positioned;
}

export function GraphPage({ project }: Props) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [enabledLayers, setEnabledLayers] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(LAYERS.map((l) => [l.key, true]))
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [timeIndex, setTimeIndex] = useState(100);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false, startX: 0, startY: 0, origX: 0, origY: 0,
  });
  const [inspectorTab, setInspectorTab] = useState<"overview" | "connections" | "timeline">("overview");

  const [fallbackNodeId, setFallbackNodeId] = useState<string | null>(null);
  const [nodeDetail, setNodeDetail] = useState<GraphNodeDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  const loadedProjectRef = useRef<number | null>(null);
  const { enabled: autoRefresh, setEnabled: setAutoRefresh, tick, refreshNow } = useAutoRefresh(15000, true);
  const projectId = project?.id ?? null;
  const selectedNodeId = searchParams.get("node") ?? fallbackNodeId;

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    const isInitial = loadedProjectRef.current !== projectId;
    (async () => {
      if (isInitial) {
        setLoading(true);
        setTimeIndex(100);
        setPlaying(false);
      }
      setError(null);
      try {
        const data = await api.getGraph(projectId);
        if (cancelled) return;
        setGraph(data);
        loadedProjectRef.current = projectId;
        setLastUpdated(new Date().toISOString());
        setFallbackNodeId((prev) => {
          if (prev && data.nodes.some((n) => n.id === prev)) return prev;
          return data.nodes.find((n) => n.type === "project")?.id ?? data.nodes[0]?.id ?? null;
        });
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load 4D Knowledge Space.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [projectId, refreshKey, tick]);

  useEffect(() => {
    if (!projectId || !selectedNodeId) return;
    let cancelled = false;
    (async () => {
      setDetailLoading(true);
      setDetailError(null);
      try {
        const detail = await api.getGraphNode(projectId, selectedNodeId);
        if (!cancelled) setNodeDetail(detail);
      } catch (e) {
        if (!cancelled) {
          setNodeDetail(null);
          setDetailError(e instanceof Error ? e.message : "Failed to load node connections.");
        }
      } finally {
        if (!cancelled) setDetailLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [projectId, selectedNodeId]);

  const activeNodeDetail = selectedNodeId && nodeDetail?.node.id === selectedNodeId ? nodeDetail : null;

  const timePoints = useMemo(() => {
    const times = (graph?.nodes || [])
      .map((n) => n.timestamp)
      .filter((t): t is string => !!t)
      .map((t) => new Date(t).getTime())
      .filter((t) => Number.isFinite(t))
      .sort((a, b) => a - b);
    return [...new Set(times)];
  }, [graph]);

  // 4D Timeline playback timer
  useEffect(() => {
    if (!playing || timePoints.length <= 1) return;
    const timer = window.setInterval(() => {
      setTimeIndex((prev) => {
        if (prev >= 100) {
          setPlaying(false);
          return 100;
        }
        const step = Math.max(2, Math.ceil(100 / Math.max(2, timePoints.length - 1)));
        return Math.min(100, prev + step);
      });
    }, 850);
    return () => window.clearInterval(timer);
  }, [playing, timePoints.length]);

  const timeCutoff = useMemo(() => {
    if (timePoints.length === 0) return null;
    const idx = Math.min(timePoints.length - 1, Math.max(0, Math.round((timeIndex / 100) * (timePoints.length - 1))));
    return timePoints[idx];
  }, [timePoints, timeIndex]);

  const activeTimeStep = useMemo(() => {
    if (timePoints.length === 0) return 0;
    return Math.min(timePoints.length, Math.max(1, Math.round((timeIndex / 100) * (timePoints.length - 1)) + 1));
  }, [timePoints.length, timeIndex]);

  const visibleGraph = useMemo(() => {
    if (!graph) return { nodes: [] as GraphNode[], edges: [] as GraphResponse["edges"] };
    const q = searchQuery.trim().toLowerCase();
    const nodes = graph.nodes.filter((n) => {
      if (n.type !== "project") {
        const layer = layerForType(n.type);
        if (layer && !enabledLayers[layer.key]) return false;
      }
      if (timeCutoff !== null && n.timestamp && n.type !== "project") {
        const t = new Date(n.timestamp).getTime();
        if (Number.isFinite(t) && t > timeCutoff) return false;
      }
      if (q && n.type !== "project") {
        const hay = `${n.label} ${n.type} ${n.id} ${JSON.stringify(n.properties || {})}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const ids = new Set(nodes.map((n) => n.id));
    const edges = graph.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
    return { nodes, edges };
  }, [graph, enabledLayers, timeCutoff, searchQuery]);

  const positioned = useMemo(() => layoutIsometric(visibleGraph.nodes), [visibleGraph.nodes]);
  const posById = useMemo(() => new Map(positioned.map((n) => [n.id, n])), [positioned]);

  const connectedIds = useMemo(() => {
    const set = new Set<string>();
    if (!selectedNodeId) return set;
    set.add(selectedNodeId);
    for (const e of visibleGraph.edges) {
      if (e.source === selectedNodeId) set.add(e.target);
      if (e.target === selectedNodeId) set.add(e.source);
    }
    return set;
  }, [visibleGraph.edges, selectedNodeId]);

  const layerCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const l of LAYERS) counts[l.key] = 0;
    for (const n of visibleGraph.nodes) {
      const l = layerForType(n.type);
      if (l) counts[l.key] = (counts[l.key] || 0) + 1;
    }
    return counts;
  }, [visibleGraph.nodes]);

  const selectNode = useCallback((nodeId: string | null) => {
    setFallbackNodeId(nodeId);
    const next = new URLSearchParams(searchParams);
    if (nodeId) next.set("node", nodeId);
    else next.delete("node");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const selectedNode = useMemo(
    () => graph?.nodes.find((n) => n.id === selectedNodeId) || null,
    [graph, selectedNodeId],
  );

  if (!project) {
    return <EmptyState title="No project selected" detail="Select or create a project from the top bar to open its 4D Knowledge Space." />;
  }

  const reportId = selectedNode?.type === "diagnostic_report"
    ? Number(selectedNode.id.split(":")[1])
    : selectedNode?.type === "fix" && selectedNode.properties?.report_id
      ? Number(selectedNode.properties.report_id)
      : null;

  return (
    <>
      {error ? <ErrorState message={error} onRetry={() => setRefreshKey((k) => k + 1)} /> : null}

      {loading ? (
        <div className="panel"><div className="panel-body"><LoadingState label="Building 4D Knowledge Space..." /></div></div>
      ) : !graph || graph.nodes.length === 0 ? (
        <div className="panel"><div className="panel-body"><EmptyState title="No project memory yet" detail="Connect a repository, run a scan, or run an error diagnosis to populate the 4D Knowledge Space." /></div></div>
      ) : (
        <div className="space4d-shell">
          {/* Left Layer & Search Sidebar */}
          <aside className="space4d-sidebar">
            <div>
              <div className="eyebrow" style={{ marginBottom: 6 }}>Search Memory</div>
              <label htmlFor="space4d-search" className="sr-only" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>Search nodes</label>
              <input
                id="space4d-search"
                className="input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search files, fixes, errors..."
              />
            </div>

            <div>
              <div className="eyebrow" style={{ marginBottom: 6 }}>Semantic Layers</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {LAYERS.map((layer) => {
                  const checked = !!enabledLayers[layer.key];
                  return (
                    <label key={layer.key} className="space4d-layer-toggle">
                      <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => setEnabledLayers((prev) => ({ ...prev, [layer.key]: e.target.checked }))}
                          style={{ accentColor: layer.color }}
                        />
                        <span className="legend-dot" style={{ background: layer.color }} />
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{layer.label}</span>
                      </span>
                      <span className="badge">{layerCounts[layer.key] ?? 0}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="space4d-mini-stack">
              <div className="eyebrow" style={{ marginBottom: 6 }}>Time View (4th Dim)</div>
              <svg viewBox="0 0 200 132" width="100%" height="132" role="img" aria-label="4D layer activity preview">
                {LAYERS.map((layer) => {
                  const cy = 20 + layer.planeIndex * 22;
                  const active = enabledLayers[layer.key] && (layerCounts[layer.key] ?? 0) > 0;
                  return (
                    <g key={layer.key} opacity={active ? 1 : 0.25}>
                      <polygon
                        points={`100,${cy - 10} 182,${cy} 100,${cy + 10} 18,${cy}`}
                        fill={layer.color}
                        fillOpacity={active ? 0.18 : 0.05}
                        stroke={layer.color}
                        strokeWidth={active ? 1.2 : 0.8}
                      />
                      <text x="186" y={cy + 3} fontSize="8" fill="#94a3b8" textAnchor="end">
                        {layerCounts[layer.key] ?? 0}
                      </text>
                    </g>
                  );
                })}
              </svg>
              <div style={{ fontSize: 11, color: "var(--text-soft)", marginTop: 4 }}>
                {visibleGraph.nodes.length} active nodes · {visibleGraph.edges.length} links
              </div>
            </div>
          </aside>

          {/* Center 4D Isometric Canvas + Bottom Timeline Scrubber */}
          <div className="space4d-canvas-wrap">
            <div className="space4d-toolbar">
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <span className="badge info">{project.name}</span>
                <span className="badge">{visibleGraph.nodes.length} / {graph.counts.nodes} nodes</span>
                <span className="badge">{visibleGraph.edges.length} connections</span>
                {lastUpdated ? <span style={{ fontSize: 11, color: "var(--text-soft)" }}>Synced {new Date(lastUpdated).toLocaleTimeString()}</span> : null}
              </div>
              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <label className="badge" style={{ display: "inline-flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                  <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} /> auto
                </label>
                <button type="button" className="btn" onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.15).toFixed(2))))}>-</button>
                <span className="badge mono">{Math.round(zoom * 100)}%</span>
                <button type="button" className="btn" onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}>+</button>
                <button type="button" className="btn" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); setTimeIndex(100); setPlaying(false); setSearchQuery(""); }}>Reset</button>
                <button type="button" className="btn" onClick={() => { refreshNow(); setRefreshKey((k) => k + 1); }}>Refresh</button>
              </div>
            </div>

            <div className="space4d-svg-box">
              {hoveredNodeId ? (() => {
                const hn = posById.get(hoveredNodeId);
                return hn ? (
                  <div style={{ position: "absolute", top: 10, left: 12, zIndex: 5, pointerEvents: "none" }} className="badge info">
                    {hn.type.replace(/_/g, " ")}: {hn.label}
                  </div>
                ) : null;
              })() : null}
              <svg
                viewBox={`${-pan.x} ${-pan.y} ${CANVAS_W} ${CANVAS_H}`}
                style={{ width: `${Math.round(zoom * 100)}%`, maxWidth: "none", height: "auto", minHeight: 540, cursor: "grab" }}
                role="img"
                aria-label="4D Isometric Knowledge Space"
                onPointerDown={(ev) => {
                  if ((ev.target as Element)?.closest("[role='button']")) return;
                  dragRef.current = { active: true, startX: ev.clientX, startY: ev.clientY, origX: pan.x, origY: pan.y };
                }}
                onPointerMove={(ev) => {
                  if (!dragRef.current.active) return;
                  const dx = (ev.clientX - dragRef.current.startX) / zoom;
                  const dy = (ev.clientY - dragRef.current.startY) / zoom;
                  setPan({ x: dragRef.current.origX + dx, y: dragRef.current.origY + dy });
                }}
                onPointerUp={() => { dragRef.current.active = false; }}
                onPointerLeave={() => { dragRef.current.active = false; }}
              >
                <defs>
                  <radialGradient id="goalGlow4d" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor="rgba(250, 204, 21, 0.48)" />
                    <stop offset="100%" stopColor="rgba(250, 204, 21, 0)" />
                  </radialGradient>
                </defs>

                {/* Stacked Isometric Layer Planes */}
                {LAYERS.map((layer) => {
                  const cy = PLANE_BASE_Y + layer.planeIndex * PLANE_STEP_Y;
                  const topY = cy - PLANE_HALF_H;
                  const botY = cy + PLANE_HALF_H;
                  const leftX = PLANE_CX - PLANE_HALF_W;
                  const rightX = PLANE_CX + PLANE_HALF_W;
                  const active = !!enabledLayers[layer.key];
                  return (
                    <g key={layer.key} opacity={active ? 1 : 0.22}>
                      <polygon
                        points={`${PLANE_CX},${topY} ${rightX},${cy} ${PLANE_CX},${botY} ${leftX},${cy}`}
                        fill={layer.color}
                        fillOpacity="0.06"
                        stroke={layer.color}
                        strokeOpacity="0.45"
                        strokeWidth="1.2"
                      />
                      <text
                        x={leftX - 16}
                        y={cy + 5}
                        textAnchor="end"
                        fontSize="14"
                        fontWeight="700"
                        fill={layer.color}
                        style={{ fontFamily: "var(--sans)" }}
                      >
                        {layer.label}
                      </text>
                    </g>
                  );
                })}

                {/* Cross-Layer Curved Edges */}
                {visibleGraph.edges.map((edge) => {
                  const a = posById.get(edge.source);
                  const b = posById.get(edge.target);
                  if (!a || !b) return null;
                  const isHighlighted = !!selectedNodeId && (edge.source === selectedNodeId || edge.target === selectedNodeId);
                  const midX = (a.x + b.x) / 2;
                  const midY = (a.y + b.y) / 2 - 18;
                  return (
                    <path
                      key={edge.id}
                      d={`M ${a.x} ${a.y} Q ${midX} ${midY} ${b.x} ${b.y}`}
                      fill="none"
                      stroke={isHighlighted ? "#5eead4" : a.color}
                      strokeOpacity={selectedNodeId ? (isHighlighted ? 0.85 : 0.14) : 0.35}
                      strokeWidth={isHighlighted ? 2.1 : 1.15}
                    />
                  );
                })}

                {/* 3D Isometric Cube Nodes */}
                {positioned.map((node) => {
                  const isProject = node.type === "project";
                  const isSelected = node.id === selectedNodeId;
                  const isConnected = connectedIds.has(node.id);
                  const dimmed = !!selectedNodeId && !isSelected && !isConnected;
                  const s = isProject ? 18 : 11;
                  return (
                    <g
                      key={node.id}
                      transform={`translate(${node.x},${node.y})`}
                      role="button"
                      tabIndex={0}
                      aria-label={`${node.type.replace(/_/g, " ")}: ${node.label}`}
                      style={{ cursor: "pointer", opacity: dimmed ? 0.3 : 1 }}
                      onMouseEnter={() => setHoveredNodeId(node.id)}
                      onMouseLeave={() => setHoveredNodeId((prev) => (prev === node.id ? null : prev))}
                      onClick={() => selectNode(node.id)}
                      onKeyDown={(ev) => {
                        if (ev.key === "Enter" || ev.key === " ") {
                          ev.preventDefault();
                          selectNode(node.id);
                        }
                      }}
                    >
                      {isProject ? <circle r="40" fill="url(#goalGlow4d)" /> : null}
                      {isSelected ? <circle r={s + 8} fill="none" stroke="#5eead4" strokeWidth="1.8" strokeDasharray="4 3" /> : null}
                      {/* Isometric cube faces */}
                      <polygon
                        points={`0,${-s} ${s},${-s * 0.45} 0,${s * 0.1} ${-s},${-s * 0.45}`}
                        fill={node.color}
                        fillOpacity="0.92"
                        stroke="#0b1120"
                        strokeWidth="0.8"
                      />
                      <polygon
                        points={`${-s},${-s * 0.45} 0,${s * 0.1} 0,${s * 0.95} ${-s},${s * 0.4}`}
                        fill={node.color}
                        fillOpacity="0.58"
                        stroke="#0b1120"
                        strokeWidth="0.8"
                      />
                      <polygon
                        points={`${s},${-s * 0.45} 0,${s * 0.1} 0,${s * 0.95} ${s},${s * 0.4}`}
                        fill={node.color}
                        fillOpacity="0.38"
                        stroke="#0b1120"
                        strokeWidth="0.8"
                      />
                      <text
                        x={s + 10}
                        y={4}
                        fontSize={isProject ? "14" : "12.5"}
                        fontWeight={isSelected || isProject ? 700 : 600}
                        fill={isSelected ? "var(--accent)" : "var(--text)"}
                        style={{ fontFamily: "var(--sans)", paintOrder: "stroke", stroke: "var(--bg-elev)", strokeWidth: "4px" }}
                      >
                        {short(node.label, isProject ? 30 : 24)}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Bottom 4D Timeline Scrubber */}
            <div className="timebar" style={{ margin: "0 14px 14px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      if (!playing && timeIndex >= 100) setTimeIndex(0);
                      setPlaying((p) => !p);
                    }}
                    disabled={timePoints.length <= 1}
                  >
                    {playing ? "Pause" : "Play 4D"}
                  </button>
                  <span style={{ fontSize: 12, fontWeight: 600, color: "var(--text)" }}>4D Timeline Scrubber</span>
                </div>
                <span className="badge info">
                  {timeCutoff ? `Snapshot: ${new Date(timeCutoff).toLocaleString()}` : "All time"}
                </span>
              </div>
              <div className="timebar-row">
                <span style={{ fontSize: 11, color: "var(--text-soft)" }}>Past</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={timePoints.length === 0 ? 100 : timeIndex}
                  onChange={(e) => { setPlaying(false); setTimeIndex(Number(e.target.value)); }}
                  disabled={timePoints.length === 0}
                  aria-label="4D Timeline scrubber"
                />
                <span style={{ fontSize: 11, color: "var(--text-soft)" }}>Now</span>
              </div>
              <div className="timebar-meta">
                <span>{timePoints.length > 0 ? new Date(timePoints[0]).toLocaleDateString() : "—"}</span>
                <span>{timePoints.length > 0 ? `Step ${activeTimeStep} of ${timePoints.length}` : "No timestamped events"}</span>
                <span>{timePoints.length > 0 ? new Date(timePoints[timePoints.length - 1]).toLocaleDateString() : "—"}</span>
              </div>
            </div>
          </div>

          {/* Right Docked Inspector */}
          <aside className="space4d-inspector">
            {selectedNode ? (
              <>
                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                    <span className="badge" style={{ color: colorFor(selectedNode.type), borderColor: `${colorFor(selectedNode.type)}55` }}>
                      {selectedNode.type.replace(/_/g, " ")}
                    </span>
                    <button type="button" className="btn" onClick={() => selectNode(null)} aria-label="Clear selection">×</button>
                  </div>
                  <h3 style={{ margin: "8px 0 4px", fontSize: 16, lineHeight: 1.3 }}>{selectedNode.label}</h3>
                  <div className="mono" style={{ fontSize: 11, color: "var(--text-soft)" }}>{selectedNode.id}</div>
                </div>

                <div className="space4d-tabs" role="tablist">
                  <button type="button" role="tab" aria-selected={inspectorTab === "overview"} className={`space4d-tab${inspectorTab === "overview" ? " active" : ""}`} onClick={() => setInspectorTab("overview")}>
                    Overview
                  </button>
                  <button type="button" role="tab" aria-selected={inspectorTab === "connections"} className={`space4d-tab${inspectorTab === "connections" ? " active" : ""}`} onClick={() => setInspectorTab("connections")}>
                    Connections ({activeNodeDetail?.relationships.length ?? 0})
                  </button>
                  <button type="button" role="tab" aria-selected={inspectorTab === "timeline"} className={`space4d-tab${inspectorTab === "timeline" ? " active" : ""}`} onClick={() => setInspectorTab("timeline")}>
                    Timeline
                  </button>
                </div>

                {inspectorTab === "overview" ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10, overflowY: "auto" }}>
                    <div className="meta">
                      <div>
                        <div className="k">Layer</div>
                        <div className="v">{layerForType(selectedNode.type)?.label || "Project Core"}</div>
                      </div>
                      <div>
                        <div className="k">Timestamp</div>
                        <div className="v">{fmt(selectedNode.timestamp)}</div>
                      </div>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {Object.entries(selectedNode.properties || {}).slice(0, 8).map(([k, v]) => (
                        <div key={k} style={{ fontSize: 12, borderBottom: "1px solid var(--border)", paddingBottom: 6 }}>
                          <div style={{ color: "var(--text-soft)", textTransform: "capitalize", fontSize: 11 }}>{k.replace(/_/g, " ")}</div>
                          <div style={{ color: "var(--text)", marginTop: 2, wordBreak: "break-word" }}>
                            {typeof v === "string" || typeof v === "number" || typeof v === "boolean"
                              ? String(v)
                              : Array.isArray(v)
                                ? `${v.length} item(s)`
                                : v ? "Object" : "—"}
                          </div>
                        </div>
                      ))}
                    </div>

                    {reportId ? (
                      <button type="button" className="btn primary" onClick={() => navigate(`/diagnosis?project=${project.id}&report=${reportId}`)}>
                        Open Full Diagnosis Report
                      </button>
                    ) : null}

                    <details>
                      <summary style={{ cursor: "pointer", fontSize: 12, color: "var(--text-muted)" }}>Raw node JSON</summary>
                      <pre className="json-pre" style={{ marginTop: 8 }}>{JSON.stringify(selectedNode.properties, null, 2)}</pre>
                    </details>
                  </div>
                ) : inspectorTab === "connections" ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10, overflowY: "auto" }}>
                    {detailLoading ? <LoadingState label="Loading connections..." /> : detailError ? <ErrorState message={detailError} /> : !activeNodeDetail || activeNodeDetail.relationships.length === 0 ? (
                      <EmptyState title="No connections" detail="This node has no edges in the current graph." />
                    ) : (
                      <>
                        {activeNodeDetail.relationships.map((edge) => {
                          const isOutgoing = edge.source === selectedNode.id;
                          const otherId = isOutgoing ? edge.target : edge.source;
                          const neighbor = activeNodeDetail.neighbors.find((n) => n.id === otherId);
                          return (
                            <button
                              key={edge.id}
                              type="button"
                              className="btn"
                              style={{ justifyContent: "space-between", textAlign: "left", width: "100%" }}
                              onClick={() => selectNode(otherId)}
                            >
                              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {isOutgoing ? "→" : "←"} {neighbor ? neighbor.label : otherId}
                              </span>
                              <span className="pill">{edge.relation.replace(/_/g, " ")}</span>
                            </button>
                          );
                        })}
                      </>
                    )}
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, overflowY: "auto" }}>
                    <div className="meta">
                      <div>
                        <div className="k">Node Created</div>
                        <div className="v">{fmt(selectedNode.timestamp)}</div>
                      </div>
                    </div>
                    {(activeNodeDetail?.neighbors || [])
                      .filter((n) => n.timestamp)
                      .sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime())
                      .slice(0, 8)
                      .map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          className="btn"
                          style={{ justifyContent: "space-between", textAlign: "left", width: "100%" }}
                          onClick={() => selectNode(n.id)}
                        >
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{n.label}</span>
                          <span className="mono" style={{ fontSize: 10, color: "var(--text-soft)" }}>{fmt(n.timestamp)}</span>
                        </button>
                      ))}
                    <button type="button" className="btn" onClick={() => navigate(`/timeline?project=${project.id}`)}>
                      View Full Project Timeline
                    </button>
                  </div>
                )}
              </>
            ) : (
              <EmptyState title="Select a node" detail="Click any 3D cube in the Knowledge Space to inspect its details, connections, and timeline." />
            )}
          </aside>
        </div>
      )}
    </>
  );
}
