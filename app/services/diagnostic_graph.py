
import asyncio
import json
import re
import sqlite3
import subprocess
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


from itertools import count as _count

_id_counter = _count(1)


def make_evidence(source, category, summary, detail=None, related_files=None,
                  project_id=None, timestamp=None, status="available", relevance="medium"):
    """Create a structured evidence item."""
    return {
        "evidence_id": f"{source}:{category}:{next(_id_counter)}",
        "source": source,
        "category": category,
        "project_id": project_id,
        "timestamp": timestamp,
        "summary": summary,
        "detail": detail,
        "related_files": related_files or [],
        "relevance": relevance,
        "status": status,
    }


# Error classification rules (order matters).
ERROR_RULES = [
    ("ModuleNotFoundError", ("ModuleNotFoundError",)),
    ("ImportError", ("ImportError",)),
    ("MissingDependency", ("No module named", "ModuleNotFoundError:", "pip install")),
    ("MissingTable", ("no such table:",)),
    ("MissingColumn", ("no such column:",)),
    ("DatabaseConnectionError", ("connection refused", "unable to open database", "OperationalError: unable to open")),
    ("SQLSyntaxError", ("syntax error", "near ")),
    ("FileNotFoundError", ("FileNotFoundError", "No such file or directory")),
    ("PermissionError", ("PermissionError",)),
    ("ConfigurationError", ("invalid literal", "KeyError", "Configuration")),
    ("TimeoutError", ("timed out", "TimeoutExpired", "timeout")),
    ("HTTPError", ("HTTPError", "status code", "rate limit", "429", "503", "502")),
]


def classify_error(text):
    """Classify an error message/stack trace. Returns None if unknown."""
    if not text:
        return None
    for name, needles in ERROR_RULES:
        if any(n in text for n in needles):
            severity = "high" if name in (
                "MissingTable", "MissingColumn", "DatabaseConnectionError") else "medium"
            return {"error_type": name, "severity": severity}
    return None


STACK_FILE_RE = re.compile(r'File "([^"]+)", line (\d+)')
TIMESTAMP_RE = re.compile(
    r'\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?')


def parse_stack_trace(text):
    """Extract timestamps and file paths from a stack trace string."""
    files = []
    for match in STACK_FILE_RE.finditer(text or ""):
        files.append(match.group(1))
    ts_match = TIMESTAMP_RE.search(text or "")
    return (ts_match.group(0) if ts_match else None), files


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
    project_id = payload.get("project_id")
    evidence = []
    seen_lines = set()

    for line in payload.get("logs", []):
        if line in seen_lines:
            continue
        seen_lines.add(line)
        low = line.lower()
        if any(k in low for k in ("error", "traceback", "exception",
                                  "operationalerror", "failed")):
            category = "error_line"
        else:
            category = "log_line"
        ts_match = TIMESTAMP_RE.search(line)
        ts = ts_match.group(0) if ts_match else None
        evidence.append(make_evidence(
            "log", category, summary=line, project_id=project_id,
            timestamp=ts))

    if payload.get("stack_trace"):
        stack_trace = payload["stack_trace"]
        ts, files = parse_stack_trace(stack_trace)
        evidence.append(make_evidence(
            "log", "stack_trace", summary="Stack trace provided",
            detail=stack_trace[:200], related_files=files,
            project_id=project_id, timestamp=ts))

    return {"log_evidence": evidence}


# 2. Database Checker
def _db_tables_readonly(db_path: Path):
    """List table names from a SQLite database, opened read-only."""
    uri = f"file:{db_path.as_posix()}?mode=ro"
    with sqlite3.connect(uri, uri=True, timeout=3) as conn:
        rows = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table'"
        ).fetchall()
    return [row[0] for row in rows]


def database_checker(state: PulsePilotState):
    payload = state["payload"]
    project_id = payload.get("project_id")
    evidence = []
    for item in payload.get("database_events", []):
        evidence.append(make_evidence(
            "database", "db_event", summary=item, project_id=project_id))

    error = payload.get("error_message", "")
    match = re.search(r"no such table: (\w+)", error)
    root = payload.get("root_path")
    db_path = None
    if root and Path(root).is_dir():
        candidate = Path(root) / "app.db"
        if candidate.is_file():
            db_path = candidate

    if db_path is not None:
        try:
            tables = _db_tables_readonly(db_path)
            evidence.append(make_evidence(
                "database", "database_info",
                summary=f"Tables in {db_path.name}: " + (", ".join(tables) if tables else "none"),
                detail=f"Database file: {db_path}", project_id=project_id))
            if match and match.group(1) not in tables:
                evidence.append(make_evidence(
                    "database", "missing_table",
                    summary=f"Table '{match.group(1)}' reported missing and confirmed absent in {db_path.name}",
                    detail=f"Verified missing table: {match.group(1)}",
                    project_id=project_id, relevance="high"))
        except sqlite3.Error as exc:
            evidence.append(make_evidence(
                "database", "database_error",
                summary=f"Database inspection failed: {exc}",
                status="error", project_id=project_id))

    if match and not any(e["category"] == "missing_table" for e in evidence):
        evidence.append(make_evidence(
            "database", "missing_table_unverified",
            summary=f"Table '{match.group(1)}' reported missing (not verified)",
            project_id=project_id, status="no_data"))

    return {"database_evidence": evidence}


# 3. Git Inspector
def _git_lines(path, *args):
    """Run a read-only git command and return its stdout lines."""
    try:
        result = subprocess.run(
            ["git", "-C", str(path), *args],
            capture_output=True, text=True, timeout=8, check=False)
        if result.returncode == 0:
            return [line for line in result.stdout.splitlines() if line.strip()]
    except (OSError, subprocess.TimeoutExpired):
        pass
    return []


def git_inspector(state: PulsePilotState):
    payload = state["payload"]
    project_id = payload.get("project_id")
    evidence = []
    for change in payload.get("git_changes", []):
        evidence.append(make_evidence(
            "git", "git_change", summary=change, project_id=project_id))
    for repo in payload.get("repositories", []) or []:
        name = repo.get("name") or repo.get("local_path") or "repository"
        path = repo.get("local_path")
        if not path or not Path(path).is_dir():
            evidence.append(make_evidence(
                "git", "repository_unavailable",
                summary=f"Repository path not available: {path}",
                project_id=project_id, status="unavailable"))
            continue
        for line in _git_lines(path, "status", "--short"):
            evidence.append(make_evidence(
                "git", "git_change", summary=line, project_id=project_id))
        for line in _git_lines(
                path, "log", "-1", "--name-only",
                "--pretty=format:Latest commit: %h %s"):
            evidence.append(make_evidence(
                "git", "git_change", summary=line, project_id=project_id))
    return {"git_evidence": evidence}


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
            make_evidence("agentplay", "session",
                          summary=f"AgentPlay session: {session.get('id', 'Unknown')}",
                          detail=f"agentTool: {session.get('agentTool', 'Unknown')}",
                          project_id=state["payload"].get("project_id")),
            make_evidence("agentplay", "totals",
                          summary=f"AgentPlay totals: {totals.get('calls', 0)} calls, {totals.get('errors', 0)} errors, {totals.get('filesTouched', 0)} files touched",
                          project_id=state["payload"].get("project_id")),
        ])

        for event in data.get("events", []):
            evidence.append(make_evidence(
                "agentplay", "event",
                summary=json.dumps(event, default=str)))

        # Automatically persist the complete session
        if session.get("id"):
            try:
                project_id = state["payload"].get("project_id", 1)

                saved = await asyncio.to_thread(
                    save_agentplay_session, data, project_id
                )

                evidence.append(make_evidence(
                    "agentplay", "persistence",
                    summary=f"SQLite persistence successful: record {saved.get('id')}, {saved.get('events')} events, {saved.get('files')} files.",
                    project_id=state["payload"].get("project_id")))

            except Exception as exc:
                evidence.append(make_evidence(
                    "agentplay", "persistence_error",
                    summary=f"SQLite persistence failed: {exc}",
                    status="error"))

    except Exception as exc:
        evidence.append(make_evidence(
            "agentplay", "unavailable",
            summary=f"AgentPlay MCP unavailable: {exc}",
            status="unavailable"))

    return {"agentplay_evidence": evidence}


# 5. Analyse Evidence
def analyse_evidence(state: PulsePilotState):
    payload = state["payload"]
    evidence = (
        state["log_evidence"]
        + state["database_evidence"]
        + state["git_evidence"]
        + state["agentplay_evidence"]
    )

    error = payload.get("error_message", "")
    classification = classify_error(error)
    if classification is None and payload.get("stack_trace"):
        classification = classify_error(payload["stack_trace"])

    verified_missing = [e for e in evidence if e["category"] == "missing_table"]
    import_error = (classification is not None and
                     classification["error_type"] in
                     ("ModuleNotFoundError", "ImportError", "MissingDependency"))
    db_conn = (classification is not None and
               classification["error_type"] == "DatabaseConnectionError")

    if verified_missing:
        table = re.search(r"no such table: (\w+)", error).group(1)
        cause = f"Missing required database table: {table}"
        confidence = 0.95
        action = "Create the missing table or fix the query that references it."
    elif import_error:
        cause = "Missing or broken Python module/import dependency"
        confidence = 0.6
        action = "Install the missing dependency or fix the import path."
    elif db_conn:
        cause = "Database connection problem"
        confidence = 0.6
        action = "Check database service, connection URL and credentials."
    else:
        cause = "Insufficient evidence to identify the root cause"
        confidence = 0.3
        action = "Review logs, Git changes and AgentPlay session history."

    affected_files = list(payload.get("source_files", []))
    seen = set(affected_files)
    for item in evidence:
        for path in item.get("related_files", []):
            if path not in seen:
                seen.add(path)
                affected_files.append(path)

    supporting = [item["evidence_id"] for item in evidence
                   if item.get("relevance") == "high"]

    if verified_missing:
        table_name = re.search(r"no such table: (\w+)", error).group(1)
        why = f"Evidence confirms the reported table is missing: {table_name}"
    elif import_error:
        why = "Error classification indicates a missing or broken Python module/import dependency."
    elif db_conn:
        why = "Database evidence indicates a connection problem."
    else:
        why = "No evidence supports a specific root cause."

    what_happened = ("The development evidence was collected from logs, database, Git and AgentPlay sources."
                      if evidence else "No evidence was collected.")

    source_status = {}
    for src in ("log", "database", "git", "agentplay"):
        items = [item for item in evidence if item["source"] == src]
        if not items:
            source_status[src] = "no_data" if src in ("log", "database", "git") else "unavailable"
        elif any(item["status"] == "available" for item in items):
            source_status[src] = "available"
        elif any(item["status"] == "unavailable" for item in items):
            source_status[src] = "unavailable"
        elif any(item["status"] == "error" for item in items):
            source_status[src] = "error"
        else:
            source_status[src] = "no_data"

    return {
        "result": {
            "likely_cause": cause,
            "confidence": confidence,
            "evidence": [item["summary"] for item in evidence],
            "structured_evidence": evidence,
            "affected_files": affected_files,
            "suggested_action": action,
            "diagnosis_source": "langgraph_with_agentplay_mcp_sqlite",
            "what_happened": what_happened,
            "why": why,
            "supporting_evidence": supporting,
            "next_steps": [action],
            "evidence_source_statuses": source_status,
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
