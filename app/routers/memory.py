from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import CodingSession, DecisionRecord, DiagnosticReport, FeatureItem, FileChange, FixRecord, Project
from app.schemas import (
    DecisionCreate,
    DecisionOut,
    FeatureCreate,
    FeatureOut,
    FeatureUpdate,
    FileChangeCreate,
    FileChangeOut,
    FixCreate,
    FixOut,
    FixUpdate,
)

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


@router.post("/features", response_model=FeatureOut, status_code=201)
def create_feature(payload: FeatureCreate, db: Session = Depends(get_db)):
    if not db.get(Project, payload.project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    item = FeatureItem(**payload.model_dump())
    db.add(item); db.commit(); db.refresh(item)
    return item


@router.get("/features", response_model=list[FeatureOut])
def list_features(project_id: int, db: Session = Depends(get_db)):
    if not db.get(Project, project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    return (db.query(FeatureItem).filter_by(project_id=project_id)
            .order_by(FeatureItem.created_at.desc()).all())


@router.patch("/features/{feature_id}", response_model=FeatureOut)
def update_feature(feature_id: int, payload: FeatureUpdate, db: Session = Depends(get_db)):
    item = db.get(FeatureItem, feature_id)
    if not item:
        raise HTTPException(status_code=404, detail="Feature not found")
    item.status = payload.status
    db.commit(); db.refresh(item)
    return item


@router.post("/decisions", response_model=DecisionOut, status_code=201)
def create_decision(payload: DecisionCreate, db: Session = Depends(get_db)):
    if not db.get(Project, payload.project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    item = DecisionRecord(**payload.model_dump())
    db.add(item); db.commit(); db.refresh(item)
    return item


@router.get("/decisions", response_model=list[DecisionOut])
def list_decisions(project_id: int, db: Session = Depends(get_db)):
    if not db.get(Project, project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    return (db.query(DecisionRecord).filter_by(project_id=project_id)
            .order_by(DecisionRecord.created_at.desc()).all())


@router.get("/projects/{project_id}/handoff")
def export_project_handoff(project_id: int, db: Session = Depends(get_db)):
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    features = db.query(FeatureItem).filter_by(project_id=project_id).order_by(FeatureItem.created_at.desc()).all()
    decisions = db.query(DecisionRecord).filter_by(project_id=project_id).order_by(DecisionRecord.created_at.desc()).all()
    fixes = db.query(FixRecord).filter_by(project_id=project_id).order_by(FixRecord.created_at.desc()).all()
    reports = db.query(DiagnosticReport).filter_by(project_id=project_id).order_by(DiagnosticReport.created_at.desc()).limit(10).all()
    sessions = db.query(CodingSession).filter_by(project_id=project_id).order_by(CodingSession.created_at.desc()).limit(5).all()
    files = db.query(FileChange).filter_by(project_id=project_id).order_by(FileChange.created_at.desc()).limit(15).all()

    lines = [
        f"# {project.name} — Project Handoff",
        "",
        project.description or "_No project description provided._",
        "",
        "## Features",
        *([f"- **[{f.status}]** {f.name}" + (f": {f.description}" if f.description else "") for f in features] or ["- None recorded yet."]),
        "",
        "## Key Decisions",
        *([f"- **{d.title}**" + (f" — {d.rationale}" if d.rationale else "") + (f" (vs. {d.alternatives})" if d.alternatives else "") for d in decisions] or ["- None recorded yet."]),
        "",
        "## Fixes & Resolutions",
        *([f"- **[{fx.status}]** {fx.description}" for fx in fixes] or ["- None recorded yet."]),
        "",
        "## Recent Diagnoses",
        *([f"- **{r.likely_cause}** (`{r.error_message[:120]}`)" for r in reports] or ["- None recorded yet."]),
        "",
        "## Recent Files Touched",
        *([f"- `{fc.file_path}` ({fc.change_type})" for fc in files] or ["- None recorded yet."]),
        "",
        "## Recent Coding Sessions",
        *([f"- **{s.title}**" + (f": {s.summary}" if s.summary else "") for s in sessions] or ["- None recorded yet."]),
    ]
    markdown = "\n".join(lines)
    return {
        "project_id": project.id,
        "project_name": project.name,
        "counts": {
            "features": len(features),
            "decisions": len(decisions),
            "fixes": len(fixes),
            "diagnoses": len(reports),
            "files": len(files),
            "sessions": len(sessions),
        },
        "markdown": markdown,
    }
