import asyncio
import json
import os
import re
import sqlite3
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import TypedDict

from langgraph.graph import END, START, StateGraph
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


BACKEND_DIR = Path(__file__).resolve().parents[2]
MCP_SERVER = BACKEND_DIR / "agentplay_mcp_server.py"
API_URL = "http://127.0.0.1:8000/api/agentplay/import"

FILE_PATH_RE = re.compile(
    r'(?:File\s+"([^"]+)"|([A-Za-z0-9_.\-/\\]+\.(?:py|ts|tsx|js|jsx|sql|json|yaml|yml)))'
)


class PulsePilotState(TypedDict):
    payload: dict
    memory_context: dict
    log_evidence: list[str]
    database_evidence: list[str]
    git_evidence: list[str]
    agentplay_evidence: list[str]
    jev_triage: dict
    result: dict


def get_engine_status() -> dict:
    """Report which diagnostic engines are currently configured."""
    return {
        "langgraph": True,
        "groq": bool(os.getenv("GROQ_API_KEY", "").strip() or os.getenv("GROQ_BACKUP_API_KEY", "").strip()),
        "groq_model": os.getenv("GROQ_MODEL", "openai/gpt-oss-120b").strip() or "openai/gpt-oss-120b",
        "huggingface": bool(os.getenv("HF_TOKEN", "").strip()),
        "hf_model": os.getenv("HF_ZEROSHOT_MODEL", "MoritzLaurer/deberta-v3-base-zeroshot-v2.0").strip(),
        "jev_ai": bool(os.getenv("TYPESAFE_API_KEY", "").strip()),
        "jev_model": os.getenv("JEV_MODEL", "jev-latest").strip() or "jev-latest",
        "gemini": bool(os.getenv("GEMINI_API_KEY", "").strip()),
        "openai": bool(os.getenv("OPENAI_API_KEY", "").strip()),
        "llm_model": os.getenv("DIAGNOSIS_LLM_MODEL", "").strip() or None,
    }


def _extract_files(*chunks: str) -> list[str]:
    seen: set[str] = set()
    files: list[str] = []
    for chunk in chunks:
        if not chunk:
            continue
        for match in FILE_PATH_RE.finditer(chunk):
            raw = (match.group(1) or match.group(2) or "").strip()
            if not raw:
                continue
            norm = raw.replace("\\", "/")
            # Skip noisy stdlib/site-packages paths when project-relative paths exist
            if norm not in seen:
                seen.add(norm)
                files.append(norm)
    return files[:15]


def _read_source_snippets(root_path: str | None, affected_files: list[str], stack_trace: str) -> list[str]:
    if not root_path or not affected_files:
        return []
    root = Path(root_path).resolve()
    if not root.is_dir():
        return []

    line_nums = [int(m) for m in re.findall(r"line\s+(\d+)", stack_trace or "", re.IGNORECASE)]
    target_line = line_nums[-1] if line_nums else None
    snippets: list[str] = []

    for rel in affected_files[:3]:
        try:
            candidate = (root / rel).resolve()
            candidate.relative_to(root)
            if not candidate.is_file():
                continue
            lines = candidate.read_text(encoding="utf-8", errors="replace").splitlines()
            if not lines:
                continue
            if target_line and 1 <= target_line <= len(lines):
                start = max(0, target_line - 10)
                end = min(len(lines), target_line + 10)
            else:
                start = 0
                end = min(len(lines), 25)
            numbered = [f"{idx + 1}: {lines[idx]}" for idx in range(start, end)]
            snippets.append(f"Source snippet ({rel}, lines {start + 1}-{end}):\n" + "\n".join(numbered))
        except (ValueError, OSError):
            continue
    return snippets


def _save_agentplay_session(data: dict, project_id: int):
    payload = json.dumps({
        "project_id": project_id,
        "session_map": data,
    }).encode("utf-8")

    request = urllib.request.Request(
        API_URL,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.loads(response.read().decode("utf-8"))


# 1. Project Memory Retriever
def memory_retriever(state: PulsePilotState):
    memory = state.get("memory_context") or {}
    return {"memory_context": memory}


# 2. Log & Stack Trace Reader
def log_reader(state: PulsePilotState):
    payload = state["payload"]
    evidence = [line for line in payload.get("logs", []) if str(line).strip()]
    if payload.get("stack_trace"):
        evidence.append("Stack trace: " + str(payload["stack_trace"]).strip())
    return {"log_evidence": evidence}


# 3. Database Checker (with read-only app.db verification)
def _db_tables_readonly(db_path: Path) -> list[str]:
    uri = f"file:{db_path.as_posix()}?mode=ro"
    with sqlite3.connect(uri, uri=True, timeout=3) as conn:
        rows = conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
    return [row[0] for row in rows]


def database_checker(state: PulsePilotState):
    payload = state["payload"]
    memory = state.get("memory_context") or {}
    evidence = [str(e) for e in payload.get("database_events", []) if str(e).strip()]
    error = payload.get("error_message", "")
    error_low = error.lower()

    match = re.search(r"no such table:\s*([A-Za-z0-9_]+)", error, re.IGNORECASE)
    root = memory.get("root_path")
    verified_missing = False
    if root and Path(root).is_dir():
        db_path = Path(root) / "app.db"
        if db_path.is_file():
            try:
                tables = _db_tables_readonly(db_path)
                evidence.append(f"Tables in {db_path.name}: {', '.join(tables) if tables else 'none'}")
                if match and match.group(1) not in tables:
                    evidence.append(f"Verified missing table in {db_path.name}: {match.group(1)}")
                    verified_missing = True
            except sqlite3.Error as exc:
                evidence.append(f"Database inspection failed: {exc}")

    if match and not verified_missing:
        evidence.append(f"Reported missing table (unverified): {match.group(1)}")
    elif any(w in error_low for w in ["database", "sql", "query", "connection refused", "sqlite", "postgres"]):
        evidence.append("Database-related error detected.")

    return {"database_evidence": evidence}


# 4. Git & File-Change Inspector
def git_inspector(state: PulsePilotState):
    git_changes = [str(g) for g in state["payload"].get("git_changes", []) if str(g).strip()]
    memory = state.get("memory_context") or {}
    for commit in memory.get("recent_commits", [])[:5]:
        git_changes.append(f"Recent commit: {commit}")
    for repo in (memory.get("repositories") or [])[:3]:
        local_path = repo.get("local_path")
        if not local_path or not Path(local_path).is_dir():
            continue
        try:
            st = subprocess.run(
                ["git", "-C", str(local_path), "status", "--short"],
                capture_output=True, text=True, timeout=5, check=False,
            )
            if st.returncode == 0:
                for line in st.stdout.splitlines()[:8]:
                    if line.strip():
                        git_changes.append(f"Repo {repo.get('name', 'git')} change: {line.rstrip()}")
        except (OSError, subprocess.TimeoutExpired):
            pass
    return {"git_evidence": git_changes}


# 5. AgentPlay MCP Reader (only when a session file is present)
async def agentplay_reader(state: PulsePilotState):
    evidence: list[str] = []
    env_file = os.getenv("AGENTPLAY_SESSION_FILE", "").strip()
    default_file = Path.home() / "cortex_viz_session.json"
    session_file_exists = (bool(env_file) and Path(env_file).expanduser().is_file()) or default_file.is_file()

    if not session_file_exists:
        return {"agentplay_evidence": evidence}

    try:
        if not MCP_SERVER.exists():
            return {"agentplay_evidence": evidence}

        params = StdioServerParameters(
            command=sys.executable,
            args=[str(MCP_SERVER)],
            cwd=str(BACKEND_DIR),
        )

        async with stdio_client(params) as (read, write):
            async with ClientSession(read, write) as client:
                await client.initialize()
                response = await client.call_tool("get_agentplay_session", {})
                structured = getattr(response, "structuredContent", None)
                if structured:
                    data = structured
                else:
                    blocks = [item.text for item in response.content if hasattr(item, "text")]
                    data = json.loads(blocks[0]) if blocks else {}

        session = data.get("session", {})
        totals = data.get("totals", {})
        repos = data.get("repos", [])

        evidence.extend([
            f"AgentPlay session: {session.get('id', 'Unknown')}",
            f"Agent tool: {session.get('agentTool', 'Unknown')}",
            f"Repositories: {repos}",
            f"Files touched: {totals.get('filesTouched', 0)}",
        ])

        if session.get("id"):
            try:
                project_id = state["payload"].get("project_id", 1)
                saved = await asyncio.to_thread(_save_agentplay_session, data, project_id)
                evidence.append(
                    f"AgentPlay persisted: record {saved.get('id')}, "
                    f"{saved.get('events')} events, {saved.get('files')} files."
                )
            except Exception as exc:
                evidence.append(f"AgentPlay persistence skipped: {exc}")

    except Exception as exc:
        evidence.append(f"AgentPlay MCP unavailable: {exc}")

    return {"agentplay_evidence": evidence}


def _try_llm_analysis(
    error_message: str,
    evidence: list[str],
    affected_files: list[str],
    memory: dict,
) -> dict | None:
    """Optionally call OpenAI, Gemini, or Groq REST API when a key is configured."""
    openai_key = os.getenv("OPENAI_API_KEY", "").strip()
    gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
    groq_keys = [
        k.strip()
        for k in (os.getenv("GROQ_API_KEY", ""), os.getenv("GROQ_BACKUP_API_KEY", ""))
        if k.strip()
    ]
    if not openai_key and not gemini_key and not groq_keys:
        return None

    prompt = (
        "You are PulsePilot's root-cause debugger. Analyze the error, evidence, "
        "affected files, and project memory below. Check past_fixes in project memory "
        "for any '[applied]' fix related to this error—if one exists, highlight that this "
        "is a regression of an applied fix. Return ONLY valid JSON with keys: "
        '"likely_cause" (concise 1-2 sentence root cause), '
        '"suggested_action" (concrete actionable fix), '
        '"confidence" (float between 0.0 and 1.0).\n\n'
        f"Error: {error_message}\n"
        f"Affected files: {json.dumps(affected_files)}\n"
        f"Evidence: {json.dumps(evidence[:20])}\n"
        f"Project memory: {json.dumps(memory, default=str)[:3000]}"
    )

    if openai_key:
        try:
            model = os.getenv("DIAGNOSIS_LLM_MODEL", "gpt-4o-mini").strip() or "gpt-4o-mini"
            body = json.dumps({
                "model": model,
                "response_format": {"type": "json_object"},
                "messages": [{"role": "user", "content": prompt}],
                "temperature": 0.2,
            }).encode("utf-8")
            req = urllib.request.Request(
                "https://api.openai.com/v1/chat/completions",
                data=body,
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {openai_key}",
                },
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=20) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
                content = raw["choices"][0]["message"]["content"]
                parsed = json.loads(content)
                return {
                    "likely_cause": str(parsed["likely_cause"]),
                    "suggested_action": str(parsed["suggested_action"]),
                    "confidence": max(0.0, min(1.0, float(parsed.get("confidence", 0.75)))),
                    "diagnosis_source": f"langgraph_llm_openai:{model}",
                }
        except Exception:
            pass

    if gemini_key:
        try:
            model = os.getenv("DIAGNOSIS_LLM_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={gemini_key}"
            body = json.dumps({
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {"responseMimeType": "application/json", "temperature": 0.2},
            }).encode("utf-8")
            req = urllib.request.Request(
                url,
                data=body,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=20) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
                content = raw["candidates"][0]["content"]["parts"][0]["text"]
                parsed = json.loads(content)
                return {
                    "likely_cause": str(parsed["likely_cause"]),
                    "suggested_action": str(parsed["suggested_action"]),
                    "confidence": max(0.0, min(1.0, float(parsed.get("confidence", 0.75)))),
                    "diagnosis_source": f"langgraph_llm_gemini:{model}",
                }
        except Exception:
            pass

    groq_model = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b").strip() or "openai/gpt-oss-120b"
    for groq_key in groq_keys:
        try:
            body = json.dumps({
                "model": groq_model,
                "response_format": {"type": "json_object"},
                "messages": [{"role": "user", "content": prompt}],
                "temperature": 0.2,
                "max_tokens": 900,
            }).encode("utf-8")
            req = urllib.request.Request(
                "https://api.groq.com/openai/v1/chat/completions",
                data=body,
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {groq_key}",
                    "User-Agent": "PulsePilot/1.0",
                },
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=20) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
                content = raw["choices"][0]["message"]["content"]
                parsed = json.loads(content)
                return {
                    "likely_cause": str(parsed["likely_cause"]),
                    "suggested_action": str(parsed["suggested_action"]),
                    "confidence": max(0.0, min(1.0, float(parsed.get("confidence", 0.75)))),
                    "diagnosis_source": f"langgraph_llm_groq:{groq_model}",
                }
        except Exception:
            continue

    return None


def _heuristic_analysis(
    error_message: str,
    current_evidence: list[str],
    affected_files: list[str],
    memory: dict,
) -> tuple[dict, list[str]]:
    err = error_message.lower()
    joined_evidence = "\n".join(current_evidence).lower()
    combined = f"{err}\n{joined_evidence}"
    extra_evidence: list[str] = []

    past_fixes = memory.get("past_fixes", [])
    recent_files = memory.get("recent_files", [])
    overlapping_files = [f for f in affected_files if any(rf.endswith(f) or f.endswith(rf) for rf in recent_files)]

    if "no such table" in combined:
        table_match = re.search(r"no such table:\s*([A-Za-z0-9_]+)", error_message, re.IGNORECASE)
        table_name = table_match.group(1) if table_match else "the target table"
        cause = f"Database schema mismatch: {table_name} does not exist in the active database."
        action = f"Run database migrations or Base.metadata.create_all() so {table_name} is created before querying."
        confidence = 0.92
    elif any(w in combined for w in ["database", "operationalerror", "sqlite", "postgres", "connection refused", "sql"]):
        cause = "Database connection, lock, or query failure."
        action = "Verify DATABASE_URL, check if the database service is running, and inspect recent schema/query changes."
        confidence = 0.74
    elif any(w in combined for w in ["cors", "access-control-allow-origin", "preflight"]):
        cause = "CORS policy mismatch between the frontend origin and backend allowed origins."
        action = "Add the active frontend origin (e.g. http://127.0.0.1:5173) to FastAPI CORSMiddleware allow_origins."
        confidence = 0.88
    elif any(w in combined for w in ["modulenotfounderror", "no module named", "cannot find module", "importerror", "import"]):
        cause = "Missing dependency or broken import path."
        action = "Install missing packages in your virtual environment/node_modules and verify relative import paths."
        confidence = 0.82
    elif any(w in combined for w in ["typeerror", "attributeerror", "keyerror", "cannot read properties", "undefined is not"]):
        cause = "Runtime type/shape mismatch or missing key/attribute on an object."
        action = "Check null/undefined guards and verify API payload shapes match frontend/backend schemas."
        confidence = 0.72
    elif any(w in combined for w in ["validationerror", "422", "jsondecodeerror", "syntaxerror"]):
        cause = "Input validation, JSON parsing, or syntax error."
        action = "Inspect the failing payload or syntax near the stack trace line and align with Pydantic/TypeScript types."
        confidence = 0.78
    elif any(w in combined for w in ["filenotfounderror", "enoent", "eperm", "eacces", "permission denied"]):
        cause = "Filesystem path missing or locked by another running process."
        action = "Verify the file path exists and stop any process holding a lock on the target file."
        confidence = 0.80
    elif any(w in combined for w in ["401", "403", "unauthorized", "forbidden"]):
        cause = "Authentication or authorization failure."
        action = "Verify API credentials, tokens, or session cookies are present and valid."
        confidence = 0.78
    elif overlapping_files:
        cause = f"Likely regression in recently modified file(s): {', '.join(overlapping_files[:3])}."
        action = f"Inspect recent changes in {', '.join(overlapping_files[:3])} alongside the stack trace."
        confidence = 0.65
    else:
        cause = "Unclassified runtime error; review collected logs and recent repository changes."
        action = "Inspect the stack trace, recent commits, and modified files to isolate the failing change."
        confidence = 0.40

    if overlapping_files and "recently modified" not in cause.lower():
        extra_evidence.append(f"Memory correlation: error references recently changed file(s): {', '.join(overlapping_files[:5])}")
        confidence = min(0.96, round(confidence + 0.05, 2))

    matching_fix = next(
        (fx for fx in past_fixes if any(tok in fx.lower() for tok in err.split()[:4] if len(tok) > 3)),
        None,
    )
    if matching_fix:
        extra_evidence.append(f"Related past fix in project memory: {matching_fix}")

    return {
        "likely_cause": cause,
        "suggested_action": action,
        "confidence": confidence,
        "diagnosis_source": "langgraph_memory_heuristic",
    }, extra_evidence


# 6. Jev AI "System One" Triage Node (TypeSafe AI)
def _call_jev_systemone(state_text: str) -> dict | None:
    api_key = os.getenv("TYPESAFE_API_KEY", "").strip()
    if not api_key:
        return None
    model = os.getenv("JEV_MODEL", "jev-latest").strip() or "jev-latest"
    body = json.dumps({
        "model": model,
        "state": state_text[:4000],
        "questions": {
            "error_category": {
                "type": "choice",
                "instructions": "Classify the primary category of this software error.",
                "criteria": {
                    "database": "SQL, SQLite, Postgres, missing table, lock, or connection errors",
                    "cors_network": "CORS preflight, fetch blocked, HTTP 5xx/timeout, or network errors",
                    "dependency_import": "Missing module, package, or broken import path",
                    "type_runtime": "TypeError, AttributeError, KeyError, null/undefined runtime crash",
                    "validation_syntax": "Pydantic ValidationError, 422, JSON parse, or SyntaxError",
                    "filesystem_permissions": "Missing file, ENOENT, EPERM, EACCES, or port lock",
                    "auth": "401/403 authentication or authorization failure",
                    "unknown": "Does not clearly fit the above categories",
                },
            },
            "severity": {
                "type": "score",
                "instructions": "Rate the operational severity of this failure.",
                "levels": ["low", "medium", "high", "critical"],
            },
            "is_regression": {
                "type": "noul",
                "instructions": "Is this error likely caused by recent file edits or git changes?",
            },
            "needs_deep_analysis": {
                "type": "noul",
                "instructions": "Does this error require deep LLM code reasoning beyond a trivial rule?",
            },
        },
    }).encode("utf-8")

    req = urllib.request.Request(
        "https://api.typesafe.ai/v1/systemone",
        data=body,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        return {
            "provider": "jev_ai",
            "model": model,
            "error_category": raw.get("error_category", {}).get("choice", "unknown"),
            "severity": raw.get("severity", {}).get("score", "medium"),
            "is_regression": float(raw.get("is_regression", {}).get("noul", 0.5)),
            "needs_deep_analysis": float(raw.get("needs_deep_analysis", {}).get("noul", 0.7)),
        }
    except Exception:
        return None


def _call_groq_triage(state_text: str) -> dict | None:
    keys = [
        k.strip()
        for k in (os.getenv("GROQ_API_KEY", ""), os.getenv("GROQ_BACKUP_API_KEY", ""))
        if k.strip()
    ]
    if not keys:
        return None
    model = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b").strip() or "openai/gpt-oss-120b"
    prompt = (
        "Classify this software error state. Return ONLY valid JSON with keys:\n"
        '- "error_category": one of ["database","cors_network","dependency_import","type_runtime","validation_syntax","filesystem_permissions","auth","unknown"]\n'
        '- "severity": one of ["low","medium","high","critical"]\n'
        '- "is_regression": float 0.0-1.0 (probability recent git/file changes caused this)\n'
        '- "needs_deep_analysis": float 0.0-1.0\n\n'
        f"{state_text[:3000]}"
    )
    body = json.dumps({
        "model": model,
        "response_format": {"type": "json_object"},
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0.1,
        "max_tokens": 800,
    }).encode("utf-8")

    for api_key in keys:
        req = urllib.request.Request(
            "https://api.groq.com/openai/v1/chat/completions",
            data=body,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
                "User-Agent": "PulsePilot/1.0",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
            parsed = json.loads(raw["choices"][0]["message"]["content"])
            return {
                "provider": "groq",
                "model": model,
                "error_category": str(parsed.get("error_category", "unknown")),
                "severity": str(parsed.get("severity", "medium")),
                "is_regression": max(0.0, min(1.0, float(parsed.get("is_regression", 0.5)))),
                "needs_deep_analysis": max(0.0, min(1.0, float(parsed.get("needs_deep_analysis", 0.7)))),
            }
        except Exception:
            continue
    return None


def _call_hf_zeroshot(state_text: str) -> dict | None:
    token = os.getenv("HF_TOKEN", "").strip()
    if not token:
        return None
    model = os.getenv("HF_ZEROSHOT_MODEL", "MoritzLaurer/deberta-v3-base-zeroshot-v2.0").strip()
    url = f"https://router.huggingface.co/hf-inference/models/{model}"
    labels = [
        "database", "cors_network", "dependency_import", "type_runtime",
        "validation_syntax", "filesystem_permissions", "auth",
    ]
    body = json.dumps({
        "inputs": state_text[:1500],
        "parameters": {"candidate_labels": labels, "multi_label": False},
    }).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "User-Agent": "PulsePilot/1.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        top_label = raw[0]["label"] if isinstance(raw, list) and raw else raw.get("labels", ["unknown"])[0]
        top_score = float(raw[0]["score"]) if isinstance(raw, list) and raw else float(raw.get("scores", [0.5])[0])
        return {
            "provider": "huggingface",
            "model": model,
            "error_category": top_label,
            "severity": "high" if top_score >= 0.75 else "medium",
            "is_regression": 0.5,
            "needs_deep_analysis": 0.75,
        }
    except Exception:
        return None


def jev_triage_node(state: PulsePilotState):
    payload = state["payload"]
    error_message = payload.get("error_message", "")
    stack_trace = str(payload.get("stack_trace", ""))
    git_snippet = "\n".join(state["git_evidence"][:6])
    state_text = f"Error: {error_message}\nStack: {stack_trace}\nGit: {git_snippet}"

    jev_res = _call_groq_triage(state_text) or _call_hf_zeroshot(state_text) or _call_jev_systemone(state_text)
    if jev_res is None:
        err_low = error_message.lower()
        cat = "unknown"
        if any(w in err_low for w in ["no such table", "sqlite", "postgres", "sql", "database"]):
            cat = "database"
        elif any(w in err_low for w in ["cors", "access-control-allow-origin", "fetch"]):
            cat = "cors_network"
        elif any(w in err_low for w in ["import", "module not found", "no module named"]):
            cat = "dependency_import"
        elif any(w in err_low for w in ["typeerror", "attributeerror", "keyerror", "undefined"]):
            cat = "type_runtime"
        elif any(w in err_low for w in ["validationerror", "422", "syntaxerror", "jsondecodeerror"]):
            cat = "validation_syntax"
        elif any(w in err_low for w in ["enoent", "eperm", "filenotfounderror", "permission"]):
            cat = "filesystem_permissions"
        elif any(w in err_low for w in ["401", "403", "unauthorized", "forbidden"]):
            cat = "auth"
        jev_res = {
            "provider": "local_triage",
            "model": "rule_triage",
            "error_category": cat,
            "severity": "high" if cat in {"database", "auth"} else "medium",
            "is_regression": 0.7 if state["git_evidence"] else 0.3,
            "needs_deep_analysis": 0.8 if cat == "unknown" else 0.6,
        }
    return {"jev_triage": jev_res}


def _route_after_jev(state: PulsePilotState) -> str:
    has_llm = bool(os.getenv("GEMINI_API_KEY", "").strip() or os.getenv("OPENAI_API_KEY", "").strip())
    if has_llm:
        return "gemini_analyst"
    return "heuristic_analyst"


def _prepare_evidence_and_files(state: PulsePilotState) -> tuple[list[str], list[str], list[str], dict, str]:
    payload = state["payload"]
    memory = state.get("memory_context") or {}
    error_message = payload.get("error_message", "")
    jev = state.get("jev_triage") or {}

    current_evidence = (
        state["log_evidence"]
        + state["database_evidence"]
        + state["git_evidence"]
        + state["agentplay_evidence"]
    )
    evidence = list(current_evidence)
    if jev:
        evidence.append(
            f"Jev Triage ({jev.get('provider', 'triage')}): category={jev.get('error_category')}, "
            f"severity={jev.get('severity')}, regression_prob={round(float(jev.get('is_regression', 0.0)), 2)}"
        )
    for past in memory.get("prior_diagnoses", [])[:3]:
        evidence.append(f"Prior diagnosis in memory: {past}")

    explicit_files = [str(f) for f in payload.get("source_files", []) if str(f).strip()]
    extracted = _extract_files(
        error_message,
        str(payload.get("stack_trace", "")),
        "\n".join(state["log_evidence"]),
        "\n".join(state["git_evidence"]),
    )
    affected_files = list(dict.fromkeys(explicit_files + extracted))

    snippets = _read_source_snippets(
        memory.get("root_path"),
        affected_files,
        str(payload.get("stack_trace", "")),
    )
    if snippets:
        evidence.extend(snippets)
    if memory.get("git_diff"):
        evidence.append("Working-tree git diff:\n" + str(memory["git_diff"])[:1200])

    return current_evidence, evidence, affected_files, memory, error_message


def _build_final_result(
    state: PulsePilotState,
    analysis: dict,
    evidence: list[str],
    affected_files: list[str],
) -> dict:
    jev = state.get("jev_triage") or {}
    structured_evidence = []
    for src, items in (
        ("log", state["log_evidence"]),
        ("database", state["database_evidence"]),
        ("git", state["git_evidence"]),
        ("agentplay", state["agentplay_evidence"]),
    ):
        for idx, text_item in enumerate(items, start=1):
            structured_evidence.append({
                "evidence_id": f"{src}:{idx}",
                "source": src,
                "summary": text_item,
                "status": "available",
                "relevance": "high" if src in {"log", "database"} else "medium",
            })

    source_statuses = {
        "log": "available" if state["log_evidence"] else "no_data",
        "database": "available" if state["database_evidence"] else "no_data",
        "git": "available" if state["git_evidence"] else "no_data",
        "agentplay": "available" if state["agentplay_evidence"] else "unavailable",
        "groq": "available" if jev.get("provider") == "groq" else "fallback",
        "huggingface": "available" if jev.get("provider") == "huggingface" else "fallback",
        "jev_ai": "available" if jev.get("provider") == "jev_ai" else "fallback",
        "gemini": "available" if "gemini" in analysis["diagnosis_source"] else "fallback",
    }

    action = analysis.get("suggested_action") or ""
    what_happened = (
        f"Collected {len(evidence)} evidence item(s) across logs, database, git, and project memory."
        if evidence else "No supporting evidence was collected."
    )
    return {
        "result": {
            "likely_cause": analysis["likely_cause"],
            "confidence": analysis["confidence"],
            "evidence": evidence,
            "structured_evidence": structured_evidence,
            "affected_files": affected_files,
            "suggested_action": action or None,
            "diagnosis_source": analysis["diagnosis_source"],
            "what_happened": what_happened,
            "why": analysis["likely_cause"],
            "next_steps": [action] if action else [],
            "evidence_source_statuses": source_statuses,
        }
    }


# 7a. Gemini / LLM Deep Analyst Node
def gemini_analyst_node(state: PulsePilotState):
    current_evidence, evidence, affected_files, memory, error_message = _prepare_evidence_and_files(state)
    jev = state.get("jev_triage") or {}
    llm_res = _try_llm_analysis(error_message, evidence, affected_files, {**memory, "jev_triage": jev})
    if llm_res:
        prov = jev.get("provider")
        if prov in {"groq", "huggingface", "jev_ai"} and "gemini" in llm_res["diagnosis_source"]:
            llm_res["diagnosis_source"] = f"langgraph_{prov}_gemini"
        analysis = llm_res
    else:
        analysis, extra_evidence = _heuristic_analysis(error_message, current_evidence, affected_files, memory)
        evidence.extend(extra_evidence)
        prov = jev.get("provider")
        if prov in {"groq", "huggingface", "jev_ai"}:
            analysis["diagnosis_source"] = f"langgraph_{prov}_heuristic"

    return _build_final_result(state, analysis, evidence, affected_files)


# 7b. Memory-Aware Heuristic Analyst Node
def heuristic_analyst_node(state: PulsePilotState):
    current_evidence, evidence, affected_files, memory, error_message = _prepare_evidence_and_files(state)
    jev = state.get("jev_triage") or {}
    analysis, extra_evidence = _heuristic_analysis(error_message, current_evidence, affected_files, memory)
    evidence.extend(extra_evidence)
    if jev.get("provider") == "jev_ai":
        analysis["diagnosis_source"] = "langgraph_jev_heuristic"

    return _build_final_result(state, analysis, evidence, affected_files)


# 8. Build LangGraph with Jev -> Gemini/Heuristic Conditional Routing
builder = StateGraph(PulsePilotState)
builder.add_node("memory_retriever", memory_retriever)
builder.add_node("log_reader", log_reader)
builder.add_node("database_checker", database_checker)
builder.add_node("git_inspector", git_inspector)
builder.add_node("agentplay_reader", agentplay_reader)
builder.add_node("jev_triage", jev_triage_node)
builder.add_node("gemini_analyst", gemini_analyst_node)
builder.add_node("heuristic_analyst", heuristic_analyst_node)

builder.add_edge(START, "memory_retriever")
builder.add_edge("memory_retriever", "log_reader")
builder.add_edge("log_reader", "database_checker")
builder.add_edge("database_checker", "git_inspector")
builder.add_edge("git_inspector", "agentplay_reader")
builder.add_edge("agentplay_reader", "jev_triage")
builder.add_conditional_edges(
    "jev_triage",
    _route_after_jev,
    {
        "gemini_analyst": "gemini_analyst",
        "heuristic_analyst": "heuristic_analyst",
    },
)
builder.add_edge("gemini_analyst", END)
builder.add_edge("heuristic_analyst", END)

diagnostic_graph = builder.compile()


def run_graph(payload: dict, memory_context: dict | None = None) -> dict:
    initial_state = {
        "payload": payload,
        "memory_context": memory_context or {},
        "log_evidence": [],
        "database_evidence": [],
        "git_evidence": [],
        "agentplay_evidence": [],
        "jev_triage": {},
        "result": {},
    }

    final_state = asyncio.run(diagnostic_graph.ainvoke(initial_state))
    return final_state["result"]
