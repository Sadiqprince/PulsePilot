
import asyncio
import json
import sys
import urllib.request
import urllib.error
from pathlib import Path
from typing import TypedDict

from langgraph.graph import StateGraph, START, END
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


# Project paths and API
BACKEND_DIR = Path(__file__).resolve().parents[2]
MCP_SERVER = BACKEND_DIR / "agentplay_mcp_server.py"
API_URL = "http://127.0.0.1:8000/api/agentplay/import"


class PulsePilotState(TypedDict):
    payload: dict
    log_evidence: list[str]
    database_evidence: list[str]
    git_evidence: list[str]
    agentplay_evidence: list[str]
    result: dict


# Save AgentPlay session to SQLite through FastAPI
def save_agentplay_session(data: dict, project_id: int):
    payload = json.dumps({
        "project_id": project_id,
        "session_map": data
    }).encode("utf-8")

    request = urllib.request.Request(
        API_URL,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST"
    )

    with urllib.request.urlopen(request, timeout=10) as response:
        return json.loads(response.read().decode("utf-8"))


# 1. Log Reader
def log_reader(state: PulsePilotState):
    payload = state["payload"]
    evidence = list(payload.get("logs", []))

    if payload.get("stack_trace"):
        evidence.append("Stack trace: " + payload["stack_trace"])

    return {"log_evidence": evidence}


# 2. Database Checker
def database_checker(state: PulsePilotState):
    payload = state["payload"]
    evidence = list(payload.get("database_events", []))
    error = payload.get("error_message", "").lower()

    if "no such table" in error:
        evidence.append("Required database table does not exist.")
    elif any(w in error for w in
             ["database", "sql", "query", "connection refused"]):
        evidence.append("Database-related error detected.")

    return {"database_evidence": evidence}


# 3. Git Inspector
def git_inspector(state: PulsePilotState):
    return {
        "git_evidence": list(state["payload"].get("git_changes", []))
    }


# 4. AgentPlay MCP Reader + Automatic SQLite Persistence
async def agentplay_reader(state: PulsePilotState):
    evidence = []

    try:
        if not MCP_SERVER.exists():
            raise FileNotFoundError("AgentPlay MCP server not found.")

        params = StdioServerParameters(
            command=sys.executable,
            args=[str(MCP_SERVER)],
            cwd=str(BACKEND_DIR)
        )

        async with stdio_client(params) as (read, write):
            async with ClientSession(read, write) as client:
                await client.initialize()

                response = await client.call_tool(
                    "get_agentplay_session", {}
                )

                structured = getattr(response, "structuredContent", None)

                if structured:
                    data = structured
                else:
                    blocks = [
                        item.text for item in response.content
                        if hasattr(item, "text")
                    ]
                    data = json.loads(blocks[0]) if blocks else {}

        session = data.get("session", {})
        totals = data.get("totals", {})
        repos = data.get("repos", [])

        evidence.extend([
            f"AgentPlay session: {session.get('id', 'Unknown')}",
            f"Agent tool: {session.get('agentTool', 'Unknown')}",
            f"Repositories: {repos}",
            f"Files touched: {totals.get('filesTouched', 0)}"
        ])

        for event in data.get("events", []):
            evidence.append(
                "AgentPlay event: " + json.dumps(event, default=str)
            )

        # Automatically persist the complete session
        if session.get("id"):
            try:
                project_id = state["payload"].get("project_id", 1)

                saved = await asyncio.to_thread(
                    save_agentplay_session, data, project_id
                )

                evidence.append(
                    f"SQLite persistence successful: "
                    f"record {saved.get('id')}, "
                    f"{saved.get('events')} events, "
                    f"{saved.get('files')} files."
                )

            except Exception as exc:
                evidence.append(
                    f"SQLite persistence failed: {exc}"
                )

    except Exception as exc:
        evidence.append(f"AgentPlay MCP unavailable: {exc}")

    return {"agentplay_evidence": evidence}


# 5. Analyse Evidence
def analyse_evidence(state: PulsePilotState):
    payload = state["payload"]
    error = payload.get("error_message", "").lower()

    evidence = (
        state["log_evidence"]
        + state["database_evidence"]
        + state["git_evidence"]
        + state["agentplay_evidence"]
    )

    if "no such table" in error:
        cause = "Database error: Required table does not exist."
        action = "Check the table name and create the missing table."
        confidence = 0.90

    elif any(w in error for w in
             ["database", "sql", "query", "connection refused"]):
        cause = "Possible database connection or query problem."
        action = "Check database service, connection URL and query."
        confidence = 0.50

    elif any(w in error for w in
             ["import", "module not found", "cannot find"]):
        cause = "Possible missing module or incorrect import path."
        action = "Check dependencies and import paths."
        confidence = 0.50

    else:
        cause = "Insufficient evidence to identify the root cause."
        action = "Review logs, Git changes and AgentPlay session history."
        confidence = 0.30

    return {
        "result": {
            "likely_cause": cause,
            "confidence": confidence,
            "evidence": evidence,
            "affected_files": payload.get("source_files", []),
            "suggested_action": action,
            "diagnosis_source": "langgraph_with_agentplay_mcp_sqlite"
        }
    }


# 6. Build LangGraph
builder = StateGraph(PulsePilotState)

builder.add_node("log_reader", log_reader)
builder.add_node("database_checker", database_checker)
builder.add_node("git_inspector", git_inspector)
builder.add_node("agentplay_reader", agentplay_reader)
builder.add_node("analyse_evidence", analyse_evidence)

builder.add_edge(START, "log_reader")
builder.add_edge("log_reader", "database_checker")
builder.add_edge("database_checker", "git_inspector")
builder.add_edge("git_inspector", "agentplay_reader")
builder.add_edge("agentplay_reader", "analyse_evidence")
builder.add_edge("analyse_evidence", END)

diagnostic_graph = builder.compile()


# 7. Function called by FastAPI
def run_graph(payload: dict) -> dict:
    initial_state = {
        "payload": payload,
        "log_evidence": [],
        "database_evidence": [],
        "git_evidence": [],
        "agentplay_evidence": [],
        "result": {}
    }

    final_state = asyncio.run(
        diagnostic_graph.ainvoke(initial_state)
    )

    return final_state["result"]
