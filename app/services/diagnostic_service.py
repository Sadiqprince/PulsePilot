import json
from sqlalchemy.orm import Session

from app.models import CodingSession, DiagnosticReport, FileChange, FixRecord, GitScan, Repository
from app.schemas import DiagnoseRequest, DiagnosisResult
from app.services.diagnostic_graph import run_graph


def _load_memory_context(project_id: int, db: Session | None) -> dict:
    if db is None:
        return {}

    file_changes = (
        db.query(FileChange)
        .filter_by(project_id=project_id)
        .order_by(FileChange.created_at.desc())
        .limit(15)
        .all()
    )
    recent_files = [fc.file_path for fc in file_changes]

    repos = db.query(Repository).filter_by(project_id=project_id).all()
    repo_ids = [r.id for r in repos]
    recent_commits: list[str] = []
    if repo_ids:
        scans = (
            db.query(GitScan)
            .filter(GitScan.repository_id.in_(repo_ids))
            .order_by(GitScan.scanned_at.desc())
            .limit(3)
            .all()
        )
        for scan in scans:
            try:
                commits = json.loads(scan.commits_json or "[]")
                for c in commits[:3]:
                    if isinstance(c, dict) and c.get("subject"):
                        recent_commits.append(f"{c.get('short_hash', '')} {c['subject']}".strip())
            except (TypeError, json.JSONDecodeError):
                pass

    fixes = (
        db.query(FixRecord)
        .filter_by(project_id=project_id)
        .order_by(FixRecord.created_at.desc())
        .limit(8)
        .all()
    )
    past_fixes = [f"[{fx.status}] {fx.description}" for fx in fixes]

    reports = (
        db.query(DiagnosticReport)
        .filter_by(project_id=project_id)
        .order_by(DiagnosticReport.created_at.desc())
        .limit(5)
        .all()
    )
    prior_diagnoses = [f"{r.likely_cause} (error: {r.error_message[:80]})" for r in reports]

    sessions = (
        db.query(CodingSession)
        .filter_by(project_id=project_id)
        .order_by(CodingSession.created_at.desc())
        .limit(5)
        .all()
    )
    recent_sessions = [s.title for s in sessions]

    return {
        "recent_files": recent_files,
        "recent_commits": recent_commits,
        "past_fixes": past_fixes,
        "prior_diagnoses": prior_diagnoses,
        "recent_sessions": recent_sessions,
    }


def run_diagnosis(payload: DiagnoseRequest, db: Session | None = None) -> DiagnosisResult:
    data = payload.model_dump()
    memory_context = _load_memory_context(payload.project_id, db)
    result = run_graph(data, memory_context=memory_context)
    return DiagnosisResult(**result)
