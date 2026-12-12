"""Read-only Knowledge Graph projection built from PulsePilot's SQLite records.

The graph is derived from existing project-memory tables; it does not duplicate
or migrate the user's existing data.
"""
import json
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    Project, CodingSession, DecisionRecord, DiagnosticReport, FeatureItem,
    FileChange, FixRecord, Repository, GitScan, AgentPlaySession,
)

router = APIRouter(prefix="/api/graph", tags=["knowledge graph"])


def _iso(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat()
    return str(value)


def _json_list(value: str | None) -> list:
    try:
        data = json.loads(value or "[]")
        return data if isinstance(data, list) else []
    except (TypeError, json.JSONDecodeError):
        return []




def _parse_datetime(value: Any) -> datetime | None:
    """Parse an ISO-8601 timestamp, accepting the common trailing Z form."""
    if not value:
        return None
    if isinstance(value, datetime):
        parsed = value
    else:
        try:
            parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        except (TypeError, ValueError):
            return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed


def _agentplay_event_time(event: dict, started_at: Any, imported_at: Any):
    """AgentPlay v1 stores event `t` as elapsed milliseconds from startedAt."""
    explicit = event.get("timestamp") or event.get("createdAt") or event.get("time")
    if explicit:
        parsed = _parse_datetime(explicit)
        if parsed:
            return parsed
    start = _parse_datetime(started_at)
    elapsed = event.get("t")
    if start is not None and isinstance(elapsed, (int, float)) and elapsed >= 0:
        return start + timedelta(milliseconds=elapsed)
    return imported_at


def _agentplay_file_time(file_item: Any, index: int, event_times: dict, imported_at: Any):
    """Use the first event sequence touching a file when the export provides it."""
    if isinstance(file_item, dict):
        first = file_item.get("first")
        if isinstance(first, int) and first in event_times:
            return event_times[first]
    return imported_at


def _node(node_id: str, node_type: str, label: str, timestamp=None, **properties):
    return {
        "id": node_id,
        "type": node_type,
        "label": str(label or node_type),
        "timestamp": _iso(timestamp),
        "properties": properties,
    }


def _edge(source: str, target: str, relation: str):
    return {"id": f"{source}|{relation}|{target}", "source": source,
            "target": target, "relation": relation}


@router.get("/{project_id}")
def get_knowledge_graph(
    project_id: int,
    since: str | None = None,
    until: str | None = None,
    db: Session = Depends(get_db),
):
    """Return graph nodes and relationships for one project.

    `since` and `until` filter time-stamped activity nodes. Project and
    repository identity nodes remain present so the graph retains context.
    """
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    def _parse_dt(raw: str | datetime | None) -> datetime | None:
        if raw is None:
            return None
        if isinstance(raw, datetime):
            return raw if raw.tzinfo else raw.replace(tzinfo=timezone.utc)
        if isinstance(raw, str):
            text = raw.strip()
            if not text:
                return None
            try:
                parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
                return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
            except ValueError:
                return None
        return None

    since_dt = None
    until_dt = None
    for label, raw in (("since", since), ("until", until)):
        if raw:
            try:
                parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
                parsed = parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
                if label == "since":
                    since_dt = parsed
                else:
                    until_dt = parsed
            except ValueError:
                raise HTTPException(status_code=422, detail=f"{label} must be ISO-8601")

    def in_range(value):
        dt = _parse_dt(value)
        if dt is None:
            return not since_dt and not until_dt
        return (not since_dt or dt >= since_dt) and (not until_dt or dt <= until_dt)

    nodes: list[dict] = []
    edges: list[dict] = []
    node_ids: set[str] = set()
    edge_ids: set[str] = set()

    def add_node(item):
        if item["id"] not in node_ids:
            nodes.append(item)
            node_ids.add(item["id"])

    def add_edge(source, target, relation):
        item = _edge(source, target, relation)
        if source in node_ids and target in node_ids and item["id"] not in edge_ids:
            edges.append(item)
            edge_ids.add(item["id"])

    project_node = f"project:{project.id}"
    add_node(_node(project_node, "project", project.name, project.created_at,
                   description=project.description, root_path=project.root_path))

    sessions = db.query(CodingSession).filter_by(project_id=project_id).all()
    reports = db.query(DiagnosticReport).filter_by(project_id=project_id).all()
    file_changes = db.query(FileChange).filter_by(project_id=project_id).all()
    fixes = db.query(FixRecord).filter_by(project_id=project_id).all()
    repositories = db.query(Repository).filter_by(project_id=project_id).all()
    repo_ids = [r.id for r in repositories]
    scans = (
        db.query(GitScan)
        .filter(GitScan.repository_id.in_(repo_ids))
        .order_by(GitScan.scanned_at.desc())
        .limit(15)
        .all()
        if repo_ids else []
    )
    agent_sessions = db.query(AgentPlaySession).filter_by(project_id=project_id).all()
    features = db.query(FeatureItem).filter_by(project_id=project_id).all()
    decisions = db.query(DecisionRecord).filter_by(project_id=project_id).all()

    for item in features:
        if in_range(item.created_at):
            feat_id = f"feature:{item.id}"
            add_node(_node(feat_id, "feature", item.name, item.created_at,
                           description=item.description, status=item.status))
            add_edge(project_node, feat_id, "has_feature")

    for item in decisions:
        if in_range(item.created_at):
            dec_id = f"decision:{item.id}"
            add_node(_node(dec_id, "decision", item.title, item.created_at,
                           rationale=item.rationale, alternatives=item.alternatives,
                           feature_id=item.feature_id))
            add_edge(project_node, dec_id, "has_decision")
            if item.feature_id is not None:
                add_edge(f"feature:{item.feature_id}", dec_id, "drives_decision")

    # Project activity nodes
    for item in sessions:
        if in_range(item.created_at):
            add_node(_node(f"coding_session:{item.id}", "coding_session", item.title,
                           item.created_at, source=item.source, summary=item.summary,
                           started_at=_iso(item.started_at), ended_at=_iso(item.ended_at)))
            add_edge(project_node, f"coding_session:{item.id}", "has_coding_session")

    for item in reports:
        if in_range(item.created_at):
            add_node(_node(f"diagnostic_report:{item.id}", "diagnostic_report",
                           item.likely_cause, item.created_at,
                           error_message=item.error_message, confidence=item.confidence,
                           diagnosis_source=item.diagnosis_source,
                           evidence=_json_list(item.evidence_json),
                           affected_files=_json_list(item.affected_files_json),
                           suggested_action=item.suggested_action))
            add_edge(project_node, f"diagnostic_report:{item.id}", "has_diagnosis")
            if item.feature_id is not None:
                add_edge(f"feature:{item.feature_id}", f"diagnostic_report:{item.id}", "has_error")

    for item in file_changes:
        if in_range(item.created_at):
            add_node(_node(f"file_change:{item.id}", "file_change", item.file_path,
                           item.created_at, file_path=item.file_path,
                           change_type=item.change_type, summary=item.summary))
            add_edge(project_node, f"file_change:{item.id}", "has_file_change")
            if item.feature_id is not None:
                add_edge(f"feature:{item.feature_id}", f"file_change:{item.id}", "touches_file")

    for item in fixes:
        if in_range(item.created_at):
            fix_id = f"fix:{item.id}"
            add_node(_node(fix_id, "fix", item.description, item.created_at,
                           status=item.status, report_id=item.report_id,
                           applied_at=_iso(item.applied_at)))
            add_edge(project_node, fix_id, "has_fix")
            if item.report_id is not None:
                add_edge(f"diagnostic_report:{item.report_id}", fix_id, "has_suggested_fix")
            if item.decision_id is not None:
                add_edge(f"decision:{item.decision_id}", fix_id, "guides_fix")

    # Repository and Git history nodes
    repo_name_by_id = {}
    for repo in repositories:
        repo_id = f"repository:{repo.id}"
        repo_name_by_id[repo.id] = repo.name
        add_node(_node(repo_id, "repository", repo.name, repo.created_at,
                       local_path=repo.local_path, remote_url=repo.remote_url,
                       provider=repo.provider))
        add_edge(project_node, repo_id, "contains_repository")

    for scan in scans:
        if in_range(scan.scanned_at):
            scan_id = f"git_scan:{scan.id}"
            add_node(_node(scan_id, "git_scan", f"{repo_name_by_id.get(scan.repository_id, 'Repository')} scan",
                           scan.scanned_at, repository_id=scan.repository_id,
                           branch=scan.branch, head_commit=scan.head_commit,
                           commit_subject=scan.commit_subject,
                           changed_count=scan.changed_count,
                           staged_count=scan.staged_count,
                           untracked_count=scan.untracked_count,
                           working_tree=_json_list(scan.status_json)))
            add_edge(f"repository:{scan.repository_id}", scan_id, "has_scan")
            for commit in _json_list(scan.commits_json):
                commit_hash = commit.get("hash") if isinstance(commit, dict) else None
                if not commit_hash:
                    continue
                commit_time = commit.get("timestamp")
                if in_range(commit_time):
                    commit_id = f"commit:{scan.repository_id}:{commit_hash}"
                    add_node(_node(
                        commit_id, "commit",
                        commit.get("subject") or commit_hash[:8],
                        commit_time,
                        hash=commit_hash,
                        short_hash=commit.get("short_hash") or commit_hash[:8],
                        author=commit.get("author"),
                        repository_id=scan.repository_id,
                        repository=repo_name_by_id.get(scan.repository_id),
                    ))
                    add_edge(scan_id, commit_id, "includes_commit")

    for item in agent_sessions:
        if in_range(item.imported_at):
            session_id = f"agentplay_session:{item.id}"
            add_node(_node(session_id, "agentplay_session",
                           f"AgentPlay: {item.agent_tool or 'coding session'}", item.imported_at,
                           session_id=item.session_key.split(":", 1)[-1],
                           agent_tool=item.agent_tool, started_at=item.started_at,
                           duration_ms=item.duration_ms, calls=item.calls,
                           errors=item.errors, files_touched=item.files_touched,
                           outcome=item.outcome))
            add_edge(project_node, session_id, "has_agentplay_session")

            # Expand imported AgentPlay maps into event and touched-file nodes.
            try:
                session_map = json.loads(item.map_json or "{}")
            except (TypeError, json.JSONDecodeError):
                session_map = {}
            event_times = {}
            for index, event in enumerate(session_map.get("events") or []):
                if not isinstance(event, dict):
                    continue
                event_time = _agentplay_event_time(event, item.started_at, item.imported_at)
                sequence = event.get("seq")
                event_key = str(event.get("id") or (f"seq-{sequence}" if sequence is not None else index))
                event_id = f"agentplay_event:{item.id}:{event_key}"
                if sequence is not None:
                    event_times[sequence] = event_time
                if in_range(event_time):
                    label = (event.get("name") or event.get("type")
                             or event.get("kind") or event.get("tool") or "AgentPlay event")
                    add_node(_node(event_id, "agentplay_event", label, event_time,
                                   session_record_id=item.id, event=event))
                    add_edge(session_id, event_id, "contains_event")
            for index, file_item in enumerate(session_map.get("files") or []):
                if isinstance(file_item, str):
                    file_path, file_data = file_item, {"path": file_item}
                elif isinstance(file_item, dict):
                    file_data = file_item
                    file_path = file_item.get("path") or file_item.get("file") or file_item.get("filePath") or f"file-{index + 1}"
                else:
                    continue
                file_id = f"agentplay_file:{item.id}:{index}"
                file_time = _agentplay_file_time(file_item, index, event_times, item.imported_at)
                if in_range(file_time):
                    add_node(_node(file_id, "agentplay_file", file_path, file_time,
                                   session_record_id=item.id, file=file_data))
                    add_edge(session_id, file_id, "touched_file")

    # Link reports and AgentPlay files to file-change records when paths match.
    file_nodes_by_path = {}
    for item in file_changes:
        file_nodes_by_path.setdefault(item.file_path.replace("\\", "/").lower(), []).append(item.id)
    for report in reports:
        report_node = f"diagnostic_report:{report.id}"
        if report_node not in node_ids:
            continue
        for path in _json_list(report.affected_files_json):
            if not isinstance(path, str):
                continue
            for file_id in file_nodes_by_path.get(path.replace("\\", "/").lower(), []):
                add_edge(report_node, f"file_change:{file_id}", "references_file_change")
    for n in list(nodes):
        if n["type"] == "agentplay_file":
            norm_path = str(n.get("label", "")).replace("\\", "/").lower()
            for file_id in file_nodes_by_path.get(norm_path, []):
                add_edge(n["id"], f"file_change:{file_id}", "matches_file_change")

    nodes.sort(key=lambda n: (n["timestamp"] or "", n["id"]))
    return {
        "project_id": project_id,
        "graph_type": "derived_project_memory_graph",
        "time_filters": {"since": since, "until": until},
        "counts": {"nodes": len(nodes), "edges": len(edges)},
        "nodes": nodes,
        "edges": edges,
    }


@router.get("/{project_id}/timeline")
def get_graph_timeline(project_id: int, db: Session = Depends(get_db)):
    """Compact chronological activity view backed by the same project records."""
    graph = get_knowledge_graph(project_id=project_id, db=db)
    events = [
        {"id": n["id"], "type": n["type"], "title": n["label"],
         "timestamp": n["timestamp"], "properties": n["properties"]}
        for n in graph["nodes"] if n["type"] not in {"project", "repository"}
    ]
    events.sort(key=lambda item: item["timestamp"] or "", reverse=True)
    return {"project_id": project_id, "count": len(events), "events": events}


@router.get("/{project_id}/search")
def search_knowledge_graph(
    project_id: int,
    q: str = Query(min_length=1, description="Text to search in node labels and properties"),
    node_type: str | None = Query(default=None, description="Optional node type filter"),
    db: Session = Depends(get_db),
):
    """Search graph nodes without requiring the frontend to download the full graph."""
    graph = get_knowledge_graph(project_id=project_id, db=db)
    needle = q.casefold()
    matches = []
    for node in graph["nodes"]:
        if node_type and node["type"] != node_type:
            continue
        haystack = json.dumps({"label": node["label"], "properties": node["properties"]},
                              ensure_ascii=False, default=str).casefold()
        if needle in haystack:
            matches.append(node)
    return {"project_id": project_id, "query": q, "node_type": node_type,
            "count": len(matches), "results": matches[:100]}


@router.get("/{project_id}/nodes/{node_id:path}")
def get_knowledge_graph_node(project_id: int, node_id: str, db: Session = Depends(get_db)):
    """Return one node plus directly connected relationships and neighboring nodes."""
    graph = get_knowledge_graph(project_id=project_id, db=db)
    node = next((item for item in graph["nodes"] if item["id"] == node_id), None)
    if node is None:
        raise HTTPException(status_code=404, detail="Graph node not found")
    relationships = [edge for edge in graph["edges"]
                     if edge["source"] == node_id or edge["target"] == node_id]
    neighbor_ids = {edge["target"] if edge["source"] == node_id else edge["source"]
                    for edge in relationships}
    neighbors = [item for item in graph["nodes"] if item["id"] in neighbor_ids]
    return {"project_id": project_id, "node": node,
            "relationships": relationships, "neighbors": neighbors}


def build_cortexviz_payload(project_id: int, db: Session) -> dict:
    """Build a read-only CortexViz-compatible Memory Galaxy, Trace, Wiki/Board, and Consolidation payload."""
    graph = get_knowledge_graph(project_id=project_id, db=db)
    timeline = get_graph_timeline(project_id=project_id, db=db)
    nodes = graph["nodes"]

    features_board: dict[str, list[dict]] = {"planned": [], "in_progress": [], "done": []}
    decisions_wiki: list[dict] = []
    fixes_board: dict[str, list[dict]] = {"suggested": [], "applied": [], "rejected": []}
    open_errors: list[dict] = []

    for node in nodes:
        ntype = node["type"]
        props = node.get("properties", {})
        if ntype == "feature":
            status = props.get("status", "planned")
            bucket = status if status in features_board else "planned"
            features_board[bucket].append({"id": node["id"], "name": node["label"], "description": props.get("description")})
        elif ntype == "decision":
            decisions_wiki.append({
                "id": node["id"],
                "title": node["label"],
                "rationale": props.get("rationale"),
                "alternatives": props.get("alternatives"),
            })
        elif ntype == "fix":
            status = props.get("status", "suggested")
            bucket = status if status in fixes_board else "suggested"
            fixes_board[bucket].append({"id": node["id"], "description": node["label"], "report_id": props.get("report_id")})
        elif ntype == "diagnostic_report":
            open_errors.append({
                "id": node["id"],
                "likely_cause": node["label"],
                "confidence": props.get("confidence"),
                "affected_files": props.get("affected_files", []),
            })

    trace_types = {"coding_session", "agentplay_session", "agentplay_event", "diagnostic_report", "file_change", "git_scan"}
    execution_trace = [ev for ev in timeline["events"] if ev["type"] in trace_types]

    return {
        "schema": "cortexviz/v1",
        "read_only": True,
        "project_id": project_id,
        "galaxy": {
            "nodes": nodes,
            "edges": graph["edges"],
            "counts": graph["counts"],
        },
        "execution_trace": {
            "count": len(execution_trace),
            "events": execution_trace,
        },
        "wiki_board": {
            "features": features_board,
            "decisions": decisions_wiki,
            "fixes": fixes_board,
        },
        "consolidation": {
            "total_nodes": len(nodes),
            "total_edges": len(graph["edges"]),
            "applied_fixes": len(fixes_board["applied"]),
            "pending_fixes": len(fixes_board["suggested"]),
            "completed_features": len(features_board["done"]),
            "diagnosed_errors": len(open_errors),
        },
    }


@router.get("/{project_id}/cortexviz")
def get_cortexviz_view(project_id: int, db: Session = Depends(get_db)):
    """Return a read-only CortexViz Memory Galaxy, Execution Trace, Wiki/Board, and Consolidation view."""
    return build_cortexviz_payload(project_id=project_id, db=db)
