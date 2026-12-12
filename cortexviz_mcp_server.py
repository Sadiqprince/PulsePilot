"""Read-only CortexViz MCP Server for PulsePilot (Memory Galaxy, Execution Trace, Wiki/Board, Consolidation)."""
from mcp.server.fastmcp import FastMCP

from app.database import SessionLocal
from app.models import Project
from app.routers.graph import build_cortexviz_payload

mcp = FastMCP("PulsePilot-CortexViz")


def _load_cortexviz(project_id: int) -> dict:
    with SessionLocal() as db:
        if not db.get(Project, project_id):
            return {"error": f"Project {project_id} not found"}
        return build_cortexviz_payload(project_id=project_id, db=db)


@mcp.tool()
def get_memory_galaxy(project_id: int) -> dict:
    """Read-only CortexViz Memory Galaxy (multi-hop knowledge graph nodes, edges, and counts)."""
    data = _load_cortexviz(project_id)
    if "error" in data:
        return data
    return {"project_id": project_id, "read_only": True, **data["galaxy"]}


@mcp.tool()
def get_execution_trace(project_id: int) -> dict:
    """Read-only CortexViz Execution Trace (chronological agent, diagnosis, file, and git events)."""
    data = _load_cortexviz(project_id)
    if "error" in data:
        return data
    return {"project_id": project_id, "read_only": True, **data["execution_trace"]}


@mcp.tool()
def get_wiki_and_board(project_id: int) -> dict:
    """Read-only CortexViz Wiki & Board (features by status, architectural decisions, and fixes)."""
    data = _load_cortexviz(project_id)
    if "error" in data:
        return data
    return {"project_id": project_id, "read_only": True, **data["wiki_board"]}


@mcp.tool()
def get_consolidation_status(project_id: int) -> dict:
    """Read-only CortexViz Consolidation Board summary (applied fixes, completed features, errors)."""
    data = _load_cortexviz(project_id)
    if "error" in data:
        return data
    return {"project_id": project_id, "read_only": True, **data["consolidation"]}


if __name__ == "__main__":
    mcp.run()
