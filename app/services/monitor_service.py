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


def _discover_log_files(root: Path) -> list[Path]:
    seen: set[Path] = set()
    candidates: list[Path] = []
    for pattern in ("logs/*.log*", "*.log*"):
        for p in root.glob(pattern):
            try:
                resolved = p.resolve()
                resolved.relative_to(root)
                if resolved.is_file() and not resolved.name.endswith(".gz") and resolved not in seen:
                    seen.add(resolved)
                    candidates.append(resolved)
            except (ValueError, OSError):
                continue
    candidates.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    return candidates[:10]


def _tail_lines(path: Path, max_bytes: int = 262144, max_lines: int = 1500) -> list[str]:
    try:
        size = path.stat().st_size
        with path.open("rb") as fh:
            if size > max_bytes:
                fh.seek(-max_bytes, 2)
            raw = fh.read().decode("utf-8", errors="replace")
        return raw.splitlines()[-max_lines:]
    except OSError:
        return []


def extract_distinct_error_messages(lines: list[str], limit: int = 5) -> tuple[list[str], list[str]]:
    """Return (all_error_lines, up_to_limit_distinct_error_messages_newest_first)."""
    error_lines = [
        line for line in lines
        if any(tok in line for tok in ("ERROR", "Traceback", "OperationalError", "Exception", "CRITICAL"))
    ]
    distinct: list[str] = []
    seen: set[str] = set()
    for line in reversed(error_lines):
        msg = line.strip()
        if not msg or msg in seen:
            continue
        if any(tok in msg for tok in ("OperationalError", "ERROR", "CRITICAL", "Exception")) or not distinct:
            seen.add(msg)
            distinct.append(msg)
            if len(distinct) >= limit:
                break
    return error_lines, distinct


def _discover_sqlite_dbs(root: Path) -> list[Path]:
    dbs: list[Path] = []
    for pattern in ("*.db", "*.sqlite", "*.sqlite3"):
        for p in root.glob(pattern):
            try:
                resolved = p.resolve()
                resolved.relative_to(root)
                if resolved.is_file():
                    dbs.append(resolved)
            except (ValueError, OSError):
                continue
    return dbs[:3]


def monitor_project(project_id: int, db):
    project = db.get(Project, project_id)
    if not project:
        raise ValueError("Project not found")
    if not project.root_path:
        raise ValueError("Set the project's root_path before monitoring")

    root = Path(project.root_path).expanduser().resolve()
    if not root.is_dir():
        raise ValueError(f"Project folder does not exist: {root}")

    log_files = _discover_log_files(root)
    lines: list[str] = []
    for lf in log_files:
        lines.extend(_tail_lines(lf))

    error_lines, distinct_errors = extract_distinct_error_messages(lines, limit=5)

    db_files = _discover_sqlite_dbs(root)
    tables = []
    db_events = []
    for db_file in db_files:
        try:
            uri = f"file:{db_file.as_posix()}?mode=ro"
            with sqlite3.connect(uri, uri=True, timeout=3) as conn:
                found = [row[0] for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
                ).fetchall()]
                tables.extend(found)
                db_events.append(f"{db_file.name}: {len(found)} table(s) ({', '.join(found[:12])})")
        except sqlite3.Error as exc:
            db_events.append(f"SQLite inspection error ({db_file.name}): {exc}")
    if not db_files:
        db_events.append("No SQLite database files found at the configured project root.")

    git_available, git_changes = _git_evidence(root)

    report_ids: list[int] = []
    for error_message in distinct_errors:
        payload = DiagnoseRequest(
            project_id=project_id,
            error_message=error_message,
            logs=error_lines[-80:],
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
        has_applied_fix = False
        if existing_report is not None:
            has_applied_fix = (
                db.query(FixRecord)
                .filter_by(report_id=existing_report.id, status="applied")
                .first()
                is not None
            )
        if existing_report is None or has_applied_fix:
            report = DiagnosticReport(
                project_id=project_id,
                error_message=error_message,
                likely_cause=result.likely_cause,
                confidence=result.confidence,
                evidence_json=json.dumps(result.evidence),
                structured_evidence_json=json.dumps(result.structured_evidence),
                affected_files_json=json.dumps(result.affected_files),
                suggested_action=result.suggested_action,
                diagnosis_source=result.diagnosis_source,
                what_happened=result.what_happened,
                why=result.why,
                next_steps_json=json.dumps(result.next_steps),
                evidence_source_statuses_json=json.dumps(result.evidence_source_statuses),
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
            report_ids.append(report.id)
        else:
            report_ids.append(existing_report.id)
    report_id = report_ids[0] if report_ids else None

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
        "log_file": str(log_files[0]) if log_files else None,
        "log_lines_read": len(lines),
        "database_file": str(db_files[0]) if db_files else None,
        "database_tables": tables,
        "git_available": git_available,
        "git_changes": git_changes,
        "diagnosis_report_id": report_id,
        "message": (
            "New diagnosis saved from log errors." if report_id
            else ("Monitoring scan completed; no ERROR entries found in the log." if log_files
                  else "Monitoring scan completed; no .log files found in project.")
        ),
    }
