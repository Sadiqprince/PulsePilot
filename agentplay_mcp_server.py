
import json
import os
from pathlib import Path
from mcp.server.fastmcp import FastMCP

mcp = FastMCP("PulsePilot-AgentPlay")

SESSION_FILE = Path(
    os.getenv("AGENTPLAY_SESSION_FILE")
    or (Path.home() / "cortex_viz_session.json")
).expanduser()


def load_session():
    if not SESSION_FILE.is_file():
        raise FileNotFoundError(
            f"AgentPlay export not found: {SESSION_FILE}. "
            "Set AGENTPLAY_SESSION_FILE in .env to the exported JSON path."
        )
    with open(SESSION_FILE, "r", encoding="utf-8") as f:
        return json.load(f)


@mcp.tool()
def list_agentplay_sessions() -> dict:
    """List AgentPlay session metadata."""
    data = load_session()
    return {
        "session": data.get("session", {}),
        "repositories": data.get("repos", []),
        "totals": data.get("totals", {})
    }


@mcp.tool()
def get_agentplay_session() -> dict:
    """Get session metadata and events."""
    return load_session()


@mcp.tool()
def search_agentplay_events(keyword: str) -> list:
    """Search events by type, model or tool."""
    data = load_session()
    results = []

    for event in data.get("events", []):
        if keyword.lower() in json.dumps(event).lower():
            results.append(event)

    return results


if __name__ == "__main__":
    mcp.run()
