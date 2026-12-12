from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import (
    AgentPlaySession,
    CodingSession,
    DecisionRecord,
    DiagnosticReport,
    FeatureItem,
    FileChange,
    FixRecord,
    GitScan,
    Project,
    Repository,
)
from app.schemas import ProjectCreate, ProjectOut, ProjectUpdate

router = APIRouter(prefix="/api/projects", tags=["projects"])

@router.post("", response_model=ProjectOut, status_code=201)
def create_project(payload: ProjectCreate, db: Session = Depends(get_db)):
    item = Project(**payload.model_dump())
    db.add(item); db.commit(); db.refresh(item)
    return item

@router.get("", response_model=list[ProjectOut])
def list_projects(db: Session = Depends(get_db)):
    return db.query(Project).order_by(Project.created_at.desc()).all()

@router.get("/{project_id}", response_model=ProjectOut)
def get_project(project_id: int, db: Session = Depends(get_db)):
    item = db.get(Project, project_id)
    if not item:
        raise HTTPException(status_code=404, detail="Project not found")
    return item

@router.patch("/{project_id}", response_model=ProjectOut)
def update_project(project_id: int, payload: ProjectUpdate, db: Session = Depends(get_db)):
    item = db.get(Project, project_id)
    if not item:
        raise HTTPException(status_code=404, detail="Project not found")
    data = payload.model_dump(exclude_unset=True)
    for k, v in data.items():
        setattr(item, k, v)
    db.commit(); db.refresh(item)
    return item

@router.delete("/{project_id}")
def delete_project(project_id: int, db: Session = Depends(get_db)):
    item = db.get(Project, project_id)
    if not item:
        raise HTTPException(status_code=404, detail="Project not found")
    repo_ids = [r.id for r in db.query(Repository.id).filter_by(project_id=project_id).all()]
    if repo_ids:
        db.query(GitScan).filter(GitScan.repository_id.in_(repo_ids)).delete(synchronize_session=False)
    db.query(FixRecord).filter_by(project_id=project_id).delete(synchronize_session=False)
    db.query(FileChange).filter_by(project_id=project_id).delete(synchronize_session=False)
    db.query(DiagnosticReport).filter_by(project_id=project_id).delete(synchronize_session=False)
    db.query(DecisionRecord).filter_by(project_id=project_id).delete(synchronize_session=False)
    db.query(FeatureItem).filter_by(project_id=project_id).delete(synchronize_session=False)
    db.query(CodingSession).filter_by(project_id=project_id).delete(synchronize_session=False)
    db.query(AgentPlaySession).filter_by(project_id=project_id).delete(synchronize_session=False)
    db.query(Repository).filter_by(project_id=project_id).delete(synchronize_session=False)
    db.delete(item)
    db.commit()
    return {"deleted": True, "id": project_id}
