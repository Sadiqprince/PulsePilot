# PulsePilot Backend â€” Consolidated Project

A local-first FastAPI + SQLite backend for PulsePilot: development memory, repository history, diagnostic reports, and a read-only Knowledge Graph API.

## Included capabilities

- Project and coding-session management.
- File-change, error/diagnosis, and fix records.
- On-demand Demo Login App monitoring: reads `logs/app.log`, inspects `app.db` read-only, and checks Git status/latest commit.
- Multi-repository Git registration and on-demand scanning (branch, HEAD, recent commits, staged/modified/untracked files).
- AgentPlay `agentplay/v1` session-map import and retrieval.
- LangGraph evidence workflow and saved diagnosis reports.
- Read-only Knowledge Graph projection with diagnosis-to-fix, repository-to-scan, scan-to-commit and AgentPlay session relationships.
- AgentPlay event timestamps reconstructed from the export's session start time plus elapsed event milliseconds.
- Swagger/OpenAPI documentation at `/docs`.

## Quick start â€” Windows PowerShell

Run from this folder (`pulsepilot_backend`):

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
Copy-Item .env.example .env
uvicorn app.main:app --reload
```

If script activation is blocked in the current PowerShell window:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\.venv\Scripts\Activate.ps1
```

Open `http://127.0.0.1:8000/docs`.

## Existing database â€” important

- This ZIP intentionally does **not** contain `pulsepilot.db`.
- Stop the old backend before replacing application files.
- Back up your existing `pulsepilot.db` before upgrading.
- Keep that database file in this folder. SQLAlchemy `create_all` creates newly introduced tables but is not a general schema migration tool.
- If you have an older database with incompatible columns, do not delete it; make a backup and request a migration after sharing the exact startup error/schema.

## Configuration

Copy `.env.example` to `.env` and adjust only when needed:

- `DATABASE_URL=sqlite:///./pulsepilot.db`
- `FRONTEND_ORIGIN=http://localhost:5173`
- `AGENTPLAY_SESSION_FILE=` (optional path to an AgentPlay `agentplay/v1` JSON export; defaults to `~/cortex_viz_session.json`)

Git must be installed and available on PATH for repository scans. On Windows, if Git reports `dubious ownership`, trust only the specific repositories you own:

```powershell
git config --global --add safe.directory C:/Users/YOUR_USER/repos/cortex-viz
git config --global --add safe.directory C:/Users/YOUR_USER/repos/agentplay
```

## API reference

### Core projects and sessions

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Health check |
| POST | `/api/projects` | Create project |
| GET | `/api/projects` | List projects |
| GET | `/api/projects/{project_id}` | Project details |
| POST | `/api/sessions` | Create coding session |
| GET | `/api/sessions?project_id=1` | List coding sessions |

### Project memory and diagnosis

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/files` | Record file change |
| GET | `/api/files?project_id=1` | List file changes |
| GET | `/api/errors?project_id=1` | List diagnosis/error records |
| POST | `/api/fixes` | Record suggested/applied fix |
| GET | `/api/fixes?project_id=1` | List fixes |
| PATCH | `/api/fixes/{fix_id}` | Update fix status |
| POST | `/api/diagnose` | Run LangGraph diagnosis, save report and create a linked suggested-fix record when an action is returned |
| GET | `/api/report/{report_id}` | Get diagnosis report |
| GET | `/api/history/{project_id}` | Combined project timeline |

### Monitoring and repositories

| Method | Endpoint | Purpose |
|---|---|---|
| PATCH | `/api/projects/{project_id}/root-path` | Set Demo Login App root folder |
| POST | `/api/monitor/{project_id}` | Scan configured logs, SQLite metadata and Git status |
| POST | `/api/repositories` | Register local Git repository |
| GET | `/api/repositories?project_id=1` | List repositories |
| DELETE | `/api/repositories/{repository_id}` | Remove repository and its scans |
| POST | `/api/repositories/{repository_id}/scan` | Scan one repository |
| POST | `/api/projects/{project_id}/scan-all` | Scan all project repositories |
| GET | `/api/git-scans?project_id=1` | List saved Git scans |

### AgentPlay

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/agentplay/import` | Import an `agentplay/v1` session map |
| GET | `/api/agentplay/sessions?project_id=1` | List imported sessions |
| GET | `/api/agentplay/sessions/{record_id}` | Retrieve full imported map |

### Knowledge Graph

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/graph/{project_id}` | Return graph `nodes`, `edges`, and counts |
| GET | `/api/graph/{project_id}/timeline` | Return chronological graph activity |
| GET | `/api/graph/{project_id}?since=...&until=...` | Filter time-stamped activity |
| GET | `/api/graph/{project_id}/search?q=...` | Search graph nodes |
| GET | `/api/graph/{project_id}/nodes/{node_id}` | Retrieve a node, relationships and neighbors |

## Register the two current repositories

Use the project ID already present in your database (currently `1`):

**Cortex Viz â€” POST `/api/repositories`**

```json
{
  "project_id": 1,
  "name": "Cortex Viz",
  "local_path": "C:/Users/YOUR_USER/repos/cortex-viz",
  "remote_url": "https://github.com/cdeust/cortex-viz.git"
}
```

**AgentPlay â€” POST `/api/repositories`**

```json
{
  "project_id": 1,
  "name": "AgentPlay",
  "local_path": "C:/Users/YOUR_USER/repos/agentplay",
  "remote_url": "https://github.com/Entelligence-AI/agentplay.git"
}
```

Run `POST /api/projects/1/scan-all` to scan both repositories.

## Example diagnosis request

`POST /api/diagnose`:

```json
{
  "project_id": 1,
  "error_message": "sqlite3.OperationalError: no such table: users",
  "logs": ["sqlite3.OperationalError: no such table: users"],
  "stack_trace": "Traceback ...",
  "database_events": ["SQLite reported no such table: users"],
  "source_files": ["app/main.py"],
  "git_changes": []
}
```

## Current scope and honest limitations

This is the consolidated backend for the features currently implemented. It is not yet the complete end-to-end PulsePilot product:

- Monitoring and Git scans are **on-demand**, not continuous background watchers.
- AgentPlay sessions are imported from exported `agentplay/v1` JSON; cloning AgentPlay does not automatically extract its live session history.
- Cortex Viz is currently registered/scanned as a Git source repository. Its visualization MCP/runtime is **not** connected to PulsePilot's database yet.
- Jev AI and a production LLM provider are not wired in. Their real API contract, authentication method, and credentials are required; the backend does not pretend this integration is complete.
- The Knowledge Graph is currently a graph projection derived from SQLite records, not a separate graph database. Edges are only emitted when supported by stored relationships or matching metadata.
- Authentication, authorization, multi-user tenancy, background job scheduling, and production deployment hardening are outside this local development MVP.
- Demo confidence scores are heuristic outputs, not calibrated probabilities.

## Project structure

```text
pulsepilot_backend/
  app/
    routers/       # API routes
    services/      # monitoring and LangGraph diagnosis
    database.py    # SQLAlchemy engine/session
    models.py      # SQLite/SQLAlchemy models
    schemas.py     # Pydantic request/response schemas
    main.py        # FastAPI application
  .env.example
  requirements.txt
  START_HERE.txt
  README.md
```


## Knowledge Graph API additions

The graph is a read-only projection over Project Memory and repository records. Imported AgentPlay maps are expanded into session-event and touched-file nodes.

- `GET /api/graph/{project_id}` â€” graph nodes and edges.
- `GET /api/graph/{project_id}/timeline` â€” chronological activity.
- `GET /api/graph/{project_id}/search?q=...&node_type=...` â€” search graph nodes.
- `GET /api/graph/{project_id}/nodes/{node_id}` â€” one node, its relationships and neighbors.

AgentPlay event/file IDs are scoped to their imported session record. Event `t` values in AgentPlay v1 exports are treated as elapsed milliseconds from `session.startedAt`; explicit event timestamps take precedence. File nodes use the timestamp of their first recorded event when available. Git commit nodes are scoped to repository and commit hash.
## Frontend (Person 3 — Chinmay)

A React + TypeScript dashboard lives in `frontend/` and connects to the real backend APIs (no hardcoded demo payloads).

### Pages
- **Dashboard** — project details, repo/session/diagnosis counts, recent diagnoses, recent activity.
- **Knowledge Graph** — graph nodes/edges from `/api/graph/{project_id}` with node detail lookup.
- **Timeline + Search** — `/api/graph/{project_id}/timeline` and `/api/graph/{project_id}/search?q=...`.
- **Diagnosis** — submits to `POST /api/diagnose` and renders root cause/evidence/confidence/action.
- **Repositories** — repository list + latest scan status/history, with scan/scan-all actions.

### Run frontend locally
1. Start backend (repo root):
   ```powershell
   py -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   Copy-Item .env.example .env
   uvicorn app.main:app --reload
   ```
2. Start frontend:
   ```powershell
   cd frontend
   npm install
   Copy-Item .env.example .env
   npm run dev
   ```

Open `http://localhost:5173`. Backend default: `http://127.0.0.1:8000` (`frontend/.env` / `VITE_API_BASE_URL`).

### Frontend notes
- Uses only fields returned by current backend endpoints (no invented API fields).
- Graph/timeline/search are based on the backend's derived graph projection.
- Monitoring/scans remain on-demand (backend limitation), so "scan status" is derived from latest scan records.
