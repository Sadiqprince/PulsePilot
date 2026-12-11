from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Project
from app.schemas import ProjectPathUpdate
from app.services.monitor_service import monitor_project

router = APIRouter(prefix="/api", tags=["automatic project monitoring"])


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
