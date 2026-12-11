"""PulsePilot MCP Server for AI coding agents (Antigravity, Claude Code, Cursor)."""
import json
from datetime import datetime, timezone

from mcp.server.fastmcp import FastMCP

from app.database import Base, SessionLocal, engine, ensure_sqlite_columns
from app.models import DecisionRecord, DiagnosticReport, FeatureItem, FixRecord, Project
from app.routers.memory import export_project_handoff
from app.schemas import DiagnoseRequest
from app.services.diagnostic_service import run_diagnosis

Base.metadata.create_all(bind=engine)
ensure_sqlite_columns(engine)

mcp = FastMCP("pulsepilot")


@mcp.tool()
def list_projects() -> list[dict]:
    """List all PulsePilot projects with their IDs, names, and root paths."""
    with SessionLocal() as db:
        rows = db.query(Project).order_by(Project.created_at.desc()).all()
        return [
            {
                "id": p.id,
                "name": p.name,
                "description": p.description,
                "root_path": p.root_path,
            }
            for p in rows
        ]


@mcp.tool()
def add_feature(project_id: int, name: str, description: str = "", status: str = "planned") -> dict:
    """Record a product feature in PulsePilot's Features Layer."""
    if status not in {"planned", "in_progress", "done"}:
        status = "planned"
    with SessionLocal() as db:
        if not db.get(Project, project_id):
            return {"error": "Project not found"}
        item = FeatureItem(
            project_id=project_id,
            name=name,
            description=description or None,
            status=status,
        )
        db.add(item)
        db.commit()
        db.refresh(item)
        return {"id": item.id, "project_id": item.project_id, "name": item.name, "status": item.status}


@mcp.tool()
def record_decision(
    project_id: int,
    title: str,
    rationale: str = "",
    alternatives: str = "",
    feature_id: int | None = None,
) -> dict:
    """Record an architectural decision in PulsePilot's Decisions Layer."""
    with SessionLocal() as db:
        if not db.get(Project, project_id):
            return {"error": "Project not found"}
        item = DecisionRecord(
            project_id=project_id,
            feature_id=feature_id,
            title=title,
            rationale=rationale or None,
            alternatives=alternatives or None,
        )
        db.add(item)
        db.commit()
        db.refresh(item)
        return {"id": item.id, "project_id": item.project_id, "title": item.title}


@mcp.tool()
def log_fix(
    project_id: int,
    description: str,
    status: str = "applied",
    report_id: int | None = None,
    decision_id: int | None = None,
) -> dict:
    """Log a fix or resolution in PulsePilot's Fixes Layer."""
    if status not in {"suggested", "applied", "rejected"}:
        status = "suggested"
    with SessionLocal() as db:
        if not db.get(Project, project_id):
            return {"error": "Project not found"}
        item = FixRecord(
            project_id=project_id,
            report_id=report_id,
            decision_id=decision_id,
            description=description,
            status=status,
            applied_at=datetime.now(timezone.utc) if status == "applied" else None,
        )
        db.add(item)
        db.commit()
        db.refresh(item)
        return {"id": item.id, "project_id": item.project_id, "status": item.status}


@mcp.tool()
def diagnose_error(project_id: int, error_message: str, stack_trace: str = "") -> dict:
    """Run PulsePilot's memory-aware root-cause diagnosis and save the report."""
    with SessionLocal() as db:
        if not db.get(Project, project_id):
            return {"error": "Project not found"}
        req = DiagnoseRequest(
            project_id=project_id,
            error_message=error_message,
            stack_trace=stack_trace or None,
        )
        res = run_diagnosis(req, db=db)
        report = DiagnosticReport(
            project_id=project_id,
            error_message=error_message,
            likely_cause=res.likely_cause,
            confidence=res.confidence,
            evidence_json=json.dumps(res.evidence),
            affected_files_json=json.dumps(res.affected_files),
            suggested_action=res.suggested_action,
            diagnosis_source=res.diagnosis_source,
        )
        db.add(report)
        db.commit()
        db.refresh(report)
        return {
            "report_id": report.id,
            "likely_cause": res.likely_cause,
            "confidence": res.confidence,
            "affected_files": res.affected_files,
            "suggested_action": res.suggested_action,
        }


@mcp.tool()
def get_handoff(project_id: int) -> dict:
    """Return a Markdown handoff summary of features, decisions, fixes, and errors."""
    with SessionLocal() as db:
        if not db.get(Project, project_id):
            return {"error": "Project not found"}
        return export_project_handoff(project_id=project_id, db=db)


if __name__ == "__main__":
    mcp.run()
