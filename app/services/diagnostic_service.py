import json
import subprocess
from pathlib import Path
from sqlalchemy.orm import Session

from app.models import CodingSession, DiagnosticReport, FileChange, FixRecord, GitScan, Project, Repository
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
    file_feature_map = {
        fc.file_path.replace("\\", "/").lower(): fc.feature_id
        for fc in file_changes
        if fc.feature_id is not None
    }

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

    project = db.get(Project, project_id)
    root_path = None
    git_diff = ""
    if project and project.root_path:
        candidate = Path(project.root_path).expanduser().resolve()
        if candidate.is_dir():
            root_path = str(candidate)
            if (candidate / ".git").exists():
                try:
                    diff_res = subprocess.run(
                        ["git", "-C", root_path, "diff", "-U2"],
                        capture_output=True, text=True, timeout=6,
                        encoding="utf-8", errors="replace", check=False,
                    )
                    if diff_res.returncode == 0 and diff_res.stdout.strip():
                        git_diff = diff_res.stdout.strip()[:2000]
                except (subprocess.TimeoutExpired, FileNotFoundError):
                    pass

    return {
        "root_path": root_path,
        "repositories": [{"id": r.id, "name": r.name, "local_path": r.local_path} for r in repos],
        "git_diff": git_diff,
        "recent_files": recent_files,
        "file_feature_map": file_feature_map,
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
