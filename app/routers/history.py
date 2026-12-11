from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import Project, CodingSession, DecisionRecord, DiagnosticReport, FeatureItem, FileChange, FixRecord, Repository, GitScan, AgentPlaySession

router = APIRouter(prefix="/api/history", tags=["history"])

@router.get("/{project_id}")
def get_history(project_id: int, db: Session = Depends(get_db)):
    if not db.get(Project, project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    sessions = db.query(CodingSession).filter_by(project_id=project_id).all()
    reports = db.query(DiagnosticReport).filter_by(project_id=project_id).all()
    events = []
    for s in sessions:
        events.append({"type": "coding_session", "id": s.id, "title": s.title,
                       "summary": s.summary, "timestamp": s.created_at})
    for r in reports:
        events.append({"type": "diagnostic_report", "id": r.id, "title": r.likely_cause,
                       "summary": r.error_message, "timestamp": r.created_at})
    files = db.query(FileChange).filter_by(project_id=project_id).all()
    for f in files:
        events.append({"type": "file_change", "id": f.id, "title": f.file_path,
                       "summary": f.summary or f.change_type, "timestamp": f.created_at})
    fixes = db.query(FixRecord).filter_by(project_id=project_id).all()
    for f in fixes:
        events.append({"type": "fix", "id": f.id, "title": f.status,
                       "summary": f.description, "timestamp": f.created_at})
    repositories = db.query(Repository).filter_by(project_id=project_id).all()
    repo_names = {r.id: r.name for r in repositories}
    scans = db.query(GitScan).filter(GitScan.repository_id.in_(list(repo_names))).all() if repo_names else []
    for scan in scans:
        events.append({"type": "git_scan", "id": scan.id,
                       "title": "Git scan: " + repo_names.get(scan.repository_id, "repository"),
                       "summary": f"Branch {scan.branch}; {scan.changed_count} changed files; HEAD {scan.head_commit}",
                       "timestamp": scan.scanned_at})
    for item in db.query(FeatureItem).filter_by(project_id=project_id).all():
        events.append({"type": "feature", "id": item.id, "title": f"Feature: {item.name}",
                       "summary": item.description or item.status, "timestamp": item.created_at})
    for item in db.query(DecisionRecord).filter_by(project_id=project_id).all():
        events.append({"type": "decision", "id": item.id, "title": f"Decision: {item.title}",
                       "summary": item.rationale or item.alternatives, "timestamp": item.created_at})
    for session in db.query(AgentPlaySession).filter_by(project_id=project_id).all():
        events.append({"type": "agentplay_session", "id": session.id,
                       "title": "AgentPlay session: " + (session.agent_tool or "unknown agent"),
                       "summary": f"{session.calls} calls, {session.errors} errors, {session.files_touched} files",
                       "timestamp": session.imported_at})
    def _sort_key(event: dict) -> float:
        ts = event.get("timestamp")
        if ts is None:
            return 0.0
        if isinstance(ts, datetime):
            dt = ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)
            return dt.timestamp()
        return 0.0

    events.sort(key=_sort_key, reverse=True)
    return {"project_id": project_id, "events": events}
