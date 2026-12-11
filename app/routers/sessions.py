from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import CodingSession, Project
from app.schemas import SessionCreate, SessionOut

router = APIRouter(prefix="/api/sessions", tags=["sessions"])

@router.post("", response_model=SessionOut, status_code=201)
def create_session(payload: SessionCreate, db: Session = Depends(get_db)):
    if not db.get(Project, payload.project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    item = CodingSession(**payload.model_dump())
    db.add(item); db.commit(); db.refresh(item)
    return item

@router.get("", response_model=list[SessionOut])
def list_sessions(project_id: int, db: Session = Depends(get_db)):
    return (db.query(CodingSession)
            .filter(CodingSession.project_id == project_id)
            .order_by(CodingSession.created_at.desc()).all())
