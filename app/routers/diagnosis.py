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
        "structured_evidence": json.loads(getattr(item, "structured_evidence_json", None) or "[]"),
        "affected_files": json.loads(item.affected_files_json or "[]"),
        "suggested_action": item.suggested_action,
        "diagnosis_source": item.diagnosis_source,
        "what_happened": getattr(item, "what_happened", None),
        "why": getattr(item, "why", None),
        "next_steps": json.loads(getattr(item, "next_steps_json", None) or "[]"),
        "evidence_source_statuses": json.loads(getattr(item, "evidence_source_statuses_json", None) or "{}"),
        "created_at": item.created_at,
    }

@router.post("/diagnose", response_model=ReportOut, status_code=201)
def diagnose(payload: DiagnoseRequest, db: Session = Depends(get_db)):
    if not db.get(Project, payload.project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    result = run_diagnosis(payload, db=db)
    inferred_feature_id = payload.feature_id
    if inferred_feature_id is None and result.affected_files:
        from app.models import FileChange
        fc_rows = (
            db.query(FileChange)
            .filter_by(project_id=payload.project_id)
            .filter(FileChange.feature_id.isnot(None))
            .all()
        )
        fc_map = {fc.file_path.replace("\\", "/").lower(): fc.feature_id for fc in fc_rows}
        for af in result.affected_files:
            hit = fc_map.get(af.replace("\\", "/").lower())
            if hit is not None:
                inferred_feature_id = hit
                break

    item = DiagnosticReport(
        project_id=payload.project_id, error_message=payload.error_message,
        likely_cause=result.likely_cause, confidence=result.confidence,
        evidence_json=json.dumps(result.evidence),
        structured_evidence_json=json.dumps(result.structured_evidence),
        affected_files_json=json.dumps(result.affected_files),
        suggested_action=result.suggested_action,
        diagnosis_source=result.diagnosis_source,
        what_happened=result.what_happened,
        why=result.why,
        next_steps_json=json.dumps(result.next_steps),
        evidence_source_statuses_json=json.dumps(result.evidence_source_statuses),
        feature_id=inferred_feature_id,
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
