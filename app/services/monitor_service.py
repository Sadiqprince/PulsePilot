import json
import sqlite3
import subprocess
from pathlib import Path

from app.models import Project, FileChange, DiagnosticReport, FixRecord
from app.schemas import DiagnoseRequest
from app.services.diagnostic_service import run_diagnosis


def _git_evidence(root: Path) -> tuple[bool, list[str]]:
    if not (root / ".git").exists():
        return False, []
    try:
        status = subprocess.run(
            ["git", "-C", str(root), "status", "--short"],
            capture_output=True, text=True, timeout=8, check=False
        )
        changes = [f"Working-tree change: {line.rstrip()}"
                   for line in status.stdout.splitlines() if line.strip()]
        recent = subprocess.run(
            ["git", "-C", str(root), "log", "-1", "--name-only", "--pretty=format:Latest commit: %h %s"],
            capture_output=True, text=True, timeout=8, check=False
        )
        if recent.returncode == 0 and recent.stdout.strip():
            changes.append(recent.stdout.strip())
        return True, changes
    except (subprocess.TimeoutExpired, FileNotFoundError):
        return False, []


def monitor_project(project_id: int, db):
    project = db.get(Project, project_id)
    if not project:
        raise ValueError("Project not found")
    if not project.root_path:
        raise ValueError("Set the project's root_path before monitoring")

    root = Path(project.root_path).expanduser().resolve()
    if not root.is_dir():
        raise ValueError(f"Project folder does not exist: {root}")

    log_path = (root / "logs" / "app.log").resolve()
    try:
        log_path.relative_to(root)
    except ValueError:
        raise ValueError("Log path is outside the configured project folder")

    lines = []
    if log_path.is_file():
        lines = log_path.read_text(encoding="utf-8", errors="replace").splitlines()[-500:]

    error_lines = [line for line in lines if "ERROR" in line or "Traceback" in line or "OperationalError" in line]
    error_message = next(
        (line for line in reversed(lines) if "OperationalError" in line or "ERROR" in line),
        ""
    )
    if not error_message and error_lines:
        error_message = error_lines[-1]
    if not error_message:
        error_message = "No error detected in the latest log entries."

    db_file = root / "app.db"
    tables = []
    db_events = []
    if db_file.is_file():
        try:
            uri = f"file:{db_file.as_posix()}?mode=ro"
            with sqlite3.connect(uri, uri=True, timeout=3) as conn:
                tables = [row[0] for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
                ).fetchall()]
                db_events.append("SQLite database opened in read-only mode.")
                db_events.append("Tables found: " + (", ".join(tables) if tables else "none"))
        except sqlite3.Error as exc:
            db_events.append(f"SQLite inspection error: {exc}")
    else:
        db_events.append("No app.db file found at the configured project root.")

    git_available, git_changes = _git_evidence(root)

    report_id = None
    if error_lines:
        payload = DiagnoseRequest(
            project_id=project_id,
            error_message=error_message,
            logs=error_lines,
            stack_trace="\n".join(error_lines[-30:]),
            database_events=db_events,
            source_files=[],
            git_changes=git_changes,
        )
        result = run_diagnosis(payload, db=db)
        existing_report = (db.query(DiagnosticReport)
                           .filter_by(project_id=project_id,
                                      error_message=error_message)
                           .order_by(DiagnosticReport.created_at.desc())
                           .first())
        if existing_report is None:
            report = DiagnosticReport(
                project_id=project_id,
                error_message=error_message,
                likely_cause=result.likely_cause,
                confidence=result.confidence,
                evidence_json=json.dumps(result.evidence),
                affected_files_json=json.dumps(result.affected_files),
                suggested_action=result.suggested_action,
                diagnosis_source="langgraph_monitor"
            )
            db.add(report)
            db.commit()
            db.refresh(report)
            if result.suggested_action:
                db.add(FixRecord(
                    project_id=project_id,
                    report_id=report.id,
                    description=result.suggested_action,
                    status="suggested",
                ))
                db.commit()
            report_id = report.id
        else:
            report_id = existing_report.id

    # Save currently visible working-tree changes as file-change events.
    for item in git_changes:
        if item.startswith("Working-tree change: "):
            detail = item[len("Working-tree change: "):]
            path_text = detail[3:].strip() if len(detail) > 3 else detail.strip()
            if path_text:
                already_saved = db.query(FileChange).filter_by(
                    project_id=project_id,
                    file_path=path_text,
                    change_type="git_working_tree",
                    summary=detail
                ).first()
                if not already_saved:
                    db.add(FileChange(
                        project_id=project_id,
                        file_path=path_text,
                        change_type="git_working_tree",
                        summary=detail
                    ))
    db.commit()

    return {
        "project_id": project_id,
        "log_file": str(log_path),
        "log_lines_read": len(lines),
        "database_file": str(db_file) if db_file.is_file() else None,
        "database_tables": tables,
        "git_available": git_available,
        "git_changes": git_changes,
        "diagnosis_report_id": report_id,
        "message": ("New diagnosis saved from log errors." if report_id
                    else "Monitoring scan completed; no ERROR entries found in the log.")
    }
