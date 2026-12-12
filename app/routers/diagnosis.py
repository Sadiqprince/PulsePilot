import json
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import DiagnosticReport, FixRecord, Project, Repository
from app.schemas import DiagnoseRequest, ReportOut
from app.services.diagnostic_service import run_diagnosis

router = APIRouter(prefix="/api", tags=["diagnosis"])

def to_dict(item):
    raw = json.loads(item.evidence_json or "[]")
    if raw and all(isinstance(e, dict) for e in raw):
        evidence = [e.get("summary") or json.dumps(e) for e in raw]
        structured = raw
    else:
        evidence = raw
        structured = []
    return {
        "id": item.id, "project_id": item.project_id,
        "error_message": item.error_message, "likely_cause": item.likely_cause,
        "confidence": item.confidence, "evidence": evidence,
        "structured_evidence": structured,
        "affected_files": json.loads(item.affected_files_json or "[]"),
        "suggested_action": item.suggested_action,
        "diagnosis_source": item.diagnosis_source, "created_at": item.created_at,
        "what_happened": getattr(item, "what_happened", None),
        "why": getattr(item, "why", None),
        "supporting_evidence": getattr(item, "supporting_evidence", None) or [],
        "next_steps": getattr(item, "next_steps", None) or [],
        "evidence_source_statuses": getattr(item, "evidence_source_statuses", None) or {},
    }

@router.post("/diagnose", response_model=ReportOut, status_code=201)
def diagnose(payload: DiagnoseRequest, db: Session = Depends(get_db)):
    project = db.get(Project, payload.project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    data = payload.model_dump()
    data["root_path"] = project.root_path
    repos = db.query(Repository).filter_by(project_id=payload.project_id).all()
    data["repositories"] = [{"id": r.id, "name": r.name, "local_path": r.local_path} for r in repos]
    result = run_diagnosis(data)
    item = DiagnosticReport(
        project_id=payload.project_id, error_message=payload.error_message,
        likely_cause=result.likely_cause, confidence=result.confidence,
        evidence_json=json.dumps(getattr(result, "structured_evidence", None) or result.evidence),
        affected_files_json=json.dumps(result.affected_files),
        suggested_action=result.suggested_action,
        diagnosis_source=result.diagnosis_source
    )
    db.add(item)
    db.flush()  # Assign the report ID before creating its linked suggested fix.

    item.what_happened = result.what_happened
    item.why = result.why
    item.supporting_evidence = result.supporting_evidence
    item.next_steps = result.next_steps
    item.evidence_source_statuses = result.evidence_source_statuses

    if result.suggested_action and result.suggested_action.strip():
        db.add(FixRecord(
            project_id=payload.project_id,
            report_id=item.id,
            description=result.suggested_action.strip(),
            status="suggested",
        ))

    db.commit()
    db.refresh(item)
    return to_dict(item)

@router.get("/report/{report_id}", response_model=ReportOut)
def get_report(report_id: int, db: Session = Depends(get_db)):
    item = db.get(DiagnosticReport, report_id)
    if not item:
        raise HTTPException(status_code=404, detail="Report not found")
    return to_dict(item)
