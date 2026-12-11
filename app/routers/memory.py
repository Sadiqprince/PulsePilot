from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import Project, DiagnosticReport, FileChange, FixRecord
from app.schemas import FileChangeCreate, FileChangeOut, FixCreate, FixOut, FixUpdate

router = APIRouter(prefix="/api", tags=["project memory"])

@router.post("/files", response_model=FileChangeOut, status_code=201)
def record_file_change(payload: FileChangeCreate, db: Session = Depends(get_db)):
    if not db.get(Project, payload.project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    item = FileChange(**payload.model_dump())
    db.add(item); db.commit(); db.refresh(item)
    return item

@router.get("/files", response_model=list[FileChangeOut])
def list_file_changes(project_id: int, db: Session = Depends(get_db)):
    if not db.get(Project, project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    return (db.query(FileChange).filter_by(project_id=project_id)
            .order_by(FileChange.created_at.desc()).all())

@router.get("/errors")
def list_errors(project_id: int, db: Session = Depends(get_db)):
    if not db.get(Project, project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    rows = (db.query(DiagnosticReport).filter_by(project_id=project_id)
            .order_by(DiagnosticReport.created_at.desc()).all())
    return [{"id": r.id, "project_id": r.project_id, "error_message": r.error_message,
             "likely_cause": r.likely_cause, "confidence": r.confidence,
             "created_at": r.created_at} for r in rows]

@router.post("/fixes", response_model=FixOut, status_code=201)
def create_fix(payload: FixCreate, db: Session = Depends(get_db)):
    if not db.get(Project, payload.project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    if payload.report_id is not None:
        report = db.get(DiagnosticReport, payload.report_id)
        if not report or report.project_id != payload.project_id:
            raise HTTPException(status_code=404, detail="Diagnosis report not found for this project")
    if payload.status not in {"suggested", "applied", "rejected"}:
        raise HTTPException(status_code=422, detail="status must be suggested, applied or rejected")
    item = FixRecord(**payload.model_dump())
    if item.status == "applied":
        item.applied_at = datetime.now(timezone.utc)
    db.add(item); db.commit(); db.refresh(item)
    return item

@router.get("/fixes", response_model=list[FixOut])
def list_fixes(project_id: int, db: Session = Depends(get_db)):
    if not db.get(Project, project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    return (db.query(FixRecord).filter_by(project_id=project_id)
            .order_by(FixRecord.created_at.desc()).all())

@router.patch("/fixes/{fix_id}", response_model=FixOut)
def update_fix(fix_id: int, payload: FixUpdate, db: Session = Depends(get_db)):
    item = db.get(FixRecord, fix_id)
    if not item:
        raise HTTPException(status_code=404, detail="Fix not found")
    item.status = payload.status
    item.applied_at = datetime.now(timezone.utc) if payload.status == "applied" else None
    db.commit(); db.refresh(item)
    return item
