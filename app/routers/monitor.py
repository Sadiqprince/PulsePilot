import json
import sqlite3
import tempfile
import zipfile
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import DiagnosticReport, FileChange, FixRecord, Project
from app.schemas import DiagnoseRequest, ProjectPathUpdate
from app.services.diagnostic_service import run_diagnosis
from app.services.monitor_service import _discover_log_files, _discover_sqlite_dbs, _tail_lines, monitor_project

router = APIRouter(prefix="/api", tags=["automatic project monitoring"])

_SKIP_PARTS = {"node_modules", ".git", ".venv", "venv", "__pycache__", "dist", "build", ".next"}
_CODE_EXTS = {".py", ".ts", ".tsx", ".js", ".jsx", ".json", ".sql", ".md", ".yml", ".yaml", ".env.example"}
_MAX_UPLOAD_BYTES = 25 * 1024 * 1024


class UploadedFileItem(BaseModel):
    path: str = Field(min_length=1, max_length=500)
    content: str = Field(default="", max_length=250_000)


class UploadFilesPayload(BaseModel):
    files: list[UploadedFileItem] = Field(default_factory=list, max_length=300)


def _safe_rel_path(raw: str) -> Path | None:
    cleaned = raw.replace("\\", "/").lstrip("/")
    rel = Path(cleaned)
    if not cleaned or rel.is_absolute() or ".." in rel.parts:
        return None
    if any(part in _SKIP_PARTS for part in rel.parts):
        return None
    return rel


def _inspect_uploaded_dir(project_id: int, root: Path, db: Session) -> dict:
    """Inspect an extracted/uploaded project directory for logs, SQLite DBs, and source files."""
    existing_paths = {
        row[0] for row in db.query(FileChange.file_path).filter_by(project_id=project_id).all()
    }
    indexed_files = 0
    for p in sorted(root.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(root).as_posix()
        if any(part in _SKIP_PARTS for part in Path(rel).parts):
            continue
        if p.suffix.lower() in _CODE_EXTS and rel not in existing_paths and indexed_files < 60:
            db.add(FileChange(
                project_id=project_id,
                file_path=rel,
                change_type="uploaded",
                summary="Indexed from uploaded project archive/folder",
            ))
            existing_paths.add(rel)
            indexed_files += 1

    log_files = _discover_log_files(root)
    lines: list[str] = []
    for lf in log_files:
        lines.extend(_tail_lines(lf))

    error_lines = [
        line for line in lines
        if any(tok in line for tok in ("ERROR", "Traceback", "OperationalError", "Exception", "CRITICAL"))
    ]
    error_message = next(
        (line for line in reversed(lines) if "OperationalError" in line or "ERROR" in line or "CRITICAL" in line),
        "",
    )
    if not error_message and error_lines:
        error_message = error_lines[-1]

    db_files = _discover_sqlite_dbs(root)
    tables: list[str] = []
    db_events: list[str] = []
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

    report_id = None
    if error_lines and error_message:
        payload = DiagnoseRequest(
            project_id=project_id,
            error_message=error_message,
            logs=error_lines[-80:],
            stack_trace="\n".join(error_lines[-30:]),
            database_events=db_events,
            source_files=[],
            git_changes=[],
        )
        result = run_diagnosis(payload, db=db)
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
        db.flush()
        report_id = report.id
        if result.suggested_action:
            db.add(FixRecord(
                project_id=project_id,
                report_id=report.id,
                description=result.suggested_action,
                status="suggested",
            ))

    db.commit()
    return {
        "project_id": project_id,
        "indexed_files": indexed_files,
        "log_files_found": len(log_files),
        "log_lines_read": len(lines),
        "database_tables": tables,
        "diagnosis_report_id": report_id,
        "message": (
            f"Indexed {indexed_files} file(s) and created diagnosis report #{report_id} from log errors."
            if report_id
            else f"Indexed {indexed_files} file(s) ({len(log_files)} log file(s), {len(tables)} DB table(s))."
        ),
    }


@router.patch("/projects/{project_id}/root-path")
def update_project_root(project_id: int, payload: ProjectPathUpdate,
                        db: Session = Depends(get_db)):
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    project.root_path = payload.root_path
    db.commit()
    db.refresh(project)
    return {"id": project.id, "name": project.name, "root_path": project.root_path}


@router.post("/monitor/{project_id}")
def scan_project(project_id: int, db: Session = Depends(get_db)):
    try:
        return monitor_project(project_id, db)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/projects/{project_id}/upload-archive")
def upload_project_archive(
    project_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    if not db.get(Project, project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    raw_bytes = file.file.read()
    if len(raw_bytes) > _MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Uploaded file exceeds 25 MB limit")

    filename = Path(file.filename or "upload.bin").name
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        if filename.lower().endswith(".zip"):
            zip_path = root / "archive.zip"
            zip_path.write_bytes(raw_bytes)
            try:
                with zipfile.ZipFile(zip_path, "r") as zf:
                    total_uncompressed = 0
                    for info in zf.infolist():
                        if info.is_dir():
                            continue
                        rel = _safe_rel_path(info.filename)
                        if rel is None:
                            continue
                        total_uncompressed += info.file_size
                        if total_uncompressed > _MAX_UPLOAD_BYTES:
                            break
                        dest = root / rel
                        dest.parent.mkdir(parents=True, exist_ok=True)
                        dest.write_bytes(zf.read(info.filename))
            except zipfile.BadZipFile:
                raise HTTPException(status_code=422, detail="Invalid .zip archive")
            zip_path.unlink(missing_ok=True)
        else:
            rel = _safe_rel_path(filename) or Path("uploaded.log")
            dest = root / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(raw_bytes)
        return _inspect_uploaded_dir(project_id, root, db)


@router.post("/projects/{project_id}/upload-files")
def upload_project_files(
    project_id: int,
    payload: UploadFilesPayload,
    db: Session = Depends(get_db),
):
    if not db.get(Project, project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        for item in payload.files:
            rel = _safe_rel_path(item.path)
            if rel is None:
                continue
            dest = root / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(item.content, encoding="utf-8", errors="replace")
        return _inspect_uploaded_dir(project_id, root, db)
