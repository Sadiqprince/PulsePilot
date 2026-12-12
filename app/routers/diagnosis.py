import json
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import DiagnosticReport, FixRecord, Project
from app.schemas import DiagnoseRequest, ReportOut
from app.services.diagnostic_graph import get_engine_status
from app.services.diagnostic_service import run_diagnosis

router = APIRouter(prefix="/api", tags=["diagnosis"])

def to_dict(item):
    return {
        "id": item.id, "project_id": item.project_id,
        "error_message": item.error_message, "likely_cause": item.likely_cause,
        "confidence": item.confidence, "evidence": json.loads(item.evidence_json or "[]"),
        "affected_files": json.loads(item.affected_files_json or "[]"),
        "suggested_action": item.suggested_action,
        "diagnosis_source": item.diagnosis_source, "created_at": item.created_at
    }

@router.post("/diagnose", response_model=ReportOut, status_code=201)
def diagnose(payload: DiagnoseRequest, db: Session = Depends(get_db)):
    if not db.get(Project, payload.project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    result = run_diagnosis(payload, db=db)
    item = DiagnosticReport(
        project_id=payload.project_id, error_message=payload.error_message,
        likely_cause=result.likely_cause, confidence=result.confidence,
        evidence_json=json.dumps(result.evidence),
        affected_files_json=json.dumps(result.affected_files),
        suggested_action=result.suggested_action,
        diagnosis_source=result.diagnosis_source
    )
    db.add(item)
    db.flush()  # Assign the report ID before creating its linked suggested fix.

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

@router.get("/diagnose/engines")
def diagnosis_engines():
    return get_engine_status()

@router.get("/report/{report_id}", response_model=ReportOut)
def get_report(report_id: int, db: Session = Depends(get_db)):
    item = db.get(DiagnosticReport, report_id)
    if not item:
        raise HTTPException(status_code=404, detail="Report not found")
    return to_dict(item)
