import json
import re
import subprocess
import urllib.error
import urllib.request
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Project, Repository, GitScan, AgentPlaySession

router = APIRouter(prefix="/api", tags=["multi-repository and AgentPlay"])

class RepositoryCreate(BaseModel):
    project_id: int
    name: str = Field(min_length=1, max_length=150)
    local_path: str = Field(default="", max_length=1000)
    remote_url: str | None = None

class AgentPlayImport(BaseModel):
    project_id: int
    session_map: dict

def _git(repo_path: str, *args: str) -> str:
    try:
        result = subprocess.run(
            ["git", "-C", repo_path, *args],
            capture_output=True, text=True, timeout=20,
            encoding="utf-8", errors="replace"
        )
    except FileNotFoundError:
        raise HTTPException(status_code=503, detail="Git is not installed or not on PATH")
    except subprocess.TimeoutExpired:
        raise HTTPException(status_code=504, detail="Git command timed out")
    if result.returncode != 0:
        raise HTTPException(status_code=422, detail=result.stderr.strip() or "Git command failed")
    return result.stdout.rstrip("\r\n")

def _parse_github_slug(url: str | None) -> str | None:
    if not url:
        return None
    m = re.search(r"github\.com[:/]([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+?)(?:\.git)?/?$", url.strip())
    return m.group(1) if m else None


def _scan_github_remote(db: Session, repo: Repository, slug: str):
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "PulsePilot/1.0"}
    try:
        meta_req = urllib.request.Request(f"https://api.github.com/repos/{slug}", headers=headers)
        with urllib.request.urlopen(meta_req, timeout=10) as resp:
            meta = json.loads(resp.read().decode("utf-8"))
        branch = meta.get("default_branch") or "main"

        commits_req = urllib.request.Request(
            f"https://api.github.com/repos/{slug}/commits?sha={branch}&per_page=30",
            headers=headers,
        )
        with urllib.request.urlopen(commits_req, timeout=10) as resp:
            raw_commits = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"GitHub API error ({exc.code}) for {slug}")
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed to scan GitHub repo {slug}: {exc}")

    commits = []
    for c in raw_commits[:30]:
        sha = c.get("sha") or ""
        commit_info = c.get("commit") or {}
        author_info = commit_info.get("author") or {}
        subject = (commit_info.get("message") or "").splitlines()[0]
        commits.append({
            "hash": sha,
            "short_hash": sha[:7],
            "author": author_info.get("name") or "unknown",
            "timestamp": author_info.get("date") or "",
            "subject": subject,
        })

    head = commits[0]["hash"] if commits else ""
    subject = commits[0]["subject"] if commits else f"Remote GitHub scan ({slug})"
    remote = repo.remote_url or f"https://github.com/{slug}.git"
    if not repo.remote_url:
        repo.remote_url = remote

    scan = GitScan(
        repository_id=repo.id, branch=branch, head_commit=head, commit_subject=subject,
        changed_count=0, staged_count=0, untracked_count=0,
        status_json="[]", commits_json=json.dumps(commits)
    )
    db.add(scan)
    db.commit()
    db.refresh(scan)
    return {
        "repository_id": repo.id, "repository": repo.name, "local_path": repo.local_path,
        "remote_url": remote, "branch": branch, "head_commit": head,
        "commit_subject": subject, "changed_count": 0,
        "staged_count": 0, "untracked_count": 0,
        "working_tree": [], "recent_commits": commits, "scan_id": scan.id,
        "scan_mode": "github_remote",
    }


def _scan_repository(db: Session, repo: Repository):
    raw_local = (repo.local_path or "").strip()
    slug = _parse_github_slug(repo.remote_url) or _parse_github_slug(raw_local)
    path = Path(raw_local).expanduser() if raw_local and raw_local != "." else None
    if path is None or not path.exists() or not path.is_dir():
        if slug:
            return _scan_github_remote(db, repo, slug)
        raise HTTPException(status_code=400, detail=f"Repository path does not exist: {repo.local_path}")
    try:
        is_tree = _git(str(path), "rev-parse", "--is-inside-work-tree").lower() == "true"
    except HTTPException:
        if slug:
            return _scan_github_remote(db, repo, slug)
        raise
    if not is_tree:
        raise HTTPException(status_code=400, detail=f"Not a Git working tree: {repo.local_path}")

    branch = _git(str(path), "branch", "--show-current") or "(detached HEAD)"
    head = _git(str(path), "rev-parse", "HEAD")
    subject = _git(str(path), "log", "-1", "--pretty=%s")
    status_text = _git(str(path), "status", "--porcelain=v1")
    status_rows = [{"status": line[:2], "file": line[3:] if len(line) > 3 else ""}
                   for line in status_text.splitlines() if line.strip()]
    # Store structured commit metadata for graph nodes and timeline display.
    commit_text = _git(
        str(path), "log", "-30",
        "--pretty=format:%H%x09%h%x09%an%x09%aI%x09%s"
    )
    commits = []
    for line in commit_text.splitlines():
        parts = line.split("\t", 4)
        if len(parts) == 5:
            commits.append({
                "hash": parts[0],
                "short_hash": parts[1],
                "author": parts[2],
                "timestamp": parts[3],
                "subject": parts[4],
            })
    remote = repo.remote_url
    if not remote and _git(str(path), "remote"):
        remote = _git(str(path), "remote", "get-url", "origin")

    staged = sum(1 for row in status_rows if len(row["status"]) > 0 and row["status"][0] not in (" ", "?"))
    untracked = sum(1 for row in status_rows if row["status"] == "??")
    scan = GitScan(
        repository_id=repo.id, branch=branch, head_commit=head, commit_subject=subject,
        changed_count=len(status_rows), staged_count=staged, untracked_count=untracked,
        status_json=json.dumps(status_rows), commits_json=json.dumps(commits)
    )
    if remote and not repo.remote_url:
        repo.remote_url = remote
    db.add(scan)
    db.commit()
    db.refresh(scan)
    return {
        "repository_id": repo.id, "repository": repo.name, "local_path": str(path),
        "remote_url": remote, "branch": branch, "head_commit": head,
        "commit_subject": subject, "changed_count": len(status_rows),
        "staged_count": staged, "untracked_count": untracked,
        "working_tree": status_rows, "recent_commits": commits, "scan_id": scan.id
    }

@router.post("/repositories", status_code=201)
def register_repository(payload: RepositoryCreate, db: Session = Depends(get_db)):
    if not db.get(Project, payload.project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    raw_local = (payload.local_path or "").strip()
    if not raw_local and not (payload.remote_url or "").strip():
        raise HTTPException(status_code=422, detail="Either local_path or remote_url is required")
    path = str(Path(raw_local).expanduser()) if raw_local else (payload.remote_url or "").strip()
    item = db.query(Repository).filter_by(project_id=payload.project_id, local_path=path).first()
    if item:
        item.name = payload.name
        item.remote_url = payload.remote_url or item.remote_url
        db.commit(); db.refresh(item)
        return {"id": item.id, "project_id": item.project_id, "name": item.name,
                "local_path": item.local_path, "remote_url": item.remote_url,
                "message": "Repository already registered; details updated"}
    item = Repository(project_id=payload.project_id, name=payload.name,
                      local_path=path, remote_url=payload.remote_url)
    db.add(item); db.commit(); db.refresh(item)
    return {"id": item.id, "project_id": item.project_id, "name": item.name,
            "local_path": item.local_path, "remote_url": item.remote_url}

@router.get("/repositories")
def list_repositories(project_id: int, db: Session = Depends(get_db)):
    if not db.get(Project, project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    rows = db.query(Repository).filter_by(project_id=project_id).order_by(Repository.id).all()
    return [{"id": r.id, "project_id": r.project_id, "name": r.name,
             "local_path": r.local_path, "remote_url": r.remote_url, "provider": r.provider}
            for r in rows]

@router.delete("/repositories/{repository_id}")
def delete_repository(repository_id: int, db: Session = Depends(get_db)):
    item = db.get(Repository, repository_id)
    if not item:
        raise HTTPException(status_code=404, detail="Repository not found")
    db.query(GitScan).filter_by(repository_id=item.id).delete()
    db.delete(item); db.commit()
    return {"deleted": True, "repository_id": repository_id}

@router.post("/repositories/{repository_id}/scan")
def scan_repository(repository_id: int, db: Session = Depends(get_db)):
    item = db.get(Repository, repository_id)
    if not item:
        raise HTTPException(status_code=404, detail="Repository not found")
    return _scan_repository(db, item)

@router.post("/projects/{project_id}/scan-all")
def scan_all_repositories(project_id: int, db: Session = Depends(get_db)):
    if not db.get(Project, project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    rows = db.query(Repository).filter_by(project_id=project_id).order_by(Repository.id).all()
    if not rows:
        raise HTTPException(status_code=404, detail="No repositories registered for this project")
    results, failures = [], []
    for item in rows:
        try:
            results.append(_scan_repository(db, item))
        except HTTPException as exc:
            failures.append({"repository_id": item.id, "repository": item.name,
                             "status_code": exc.status_code, "error": exc.detail})
    return {"project_id": project_id, "scanned": len(results),
            "failed": len(failures), "results": results, "failures": failures}

@router.get("/git-scans")
def list_git_scans(project_id: int, db: Session = Depends(get_db)):
    if not db.get(Project, project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    repos = db.query(Repository).filter_by(project_id=project_id).all()
    ids = [r.id for r in repos]
    scans = db.query(GitScan).filter(GitScan.repository_id.in_(ids)).order_by(
        GitScan.scanned_at.desc()).all() if ids else []
    names = {r.id: r.name for r in repos}
    return [{"id": s.id, "repository_id": s.repository_id,
             "repository": names.get(s.repository_id), "branch": s.branch,
             "head_commit": s.head_commit, "commit_subject": s.commit_subject,
             "changed_count": s.changed_count, "staged_count": s.staged_count,
             "untracked_count": s.untracked_count,
             "working_tree": json.loads(s.status_json or "[]"),
             "recent_commits": json.loads(s.commits_json or "[]"),
             "scanned_at": s.scanned_at} for s in scans]

@router.post("/agentplay/import", status_code=201)
def import_agentplay_map(payload: AgentPlayImport, db: Session = Depends(get_db)):
    if not db.get(Project, payload.project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    data = payload.session_map
    if data.get("schema") != "agentplay/v1":
        raise HTTPException(status_code=422, detail="Expected AgentPlay schema agentplay/v1")
    session = data.get("session") or {}
    totals = data.get("totals") or {}
    key = session.get("id")
    if not isinstance(key, str) or not key:
        raise HTTPException(status_code=422, detail="session.id is required")
    events, files = data.get("events") or [], data.get("files") or []
    unique_key = f"{payload.project_id}:{key}"
    item = db.query(AgentPlaySession).filter_by(session_key=unique_key).first()
    was_existing = item is not None
    values = {
        "project_id": payload.project_id, "session_key": unique_key,
        "agent_tool": session.get("agentTool"), "started_at": session.get("startedAt"),
        "duration_ms": session.get("durationMs"), "calls": totals.get("calls") or 0,
        "errors": totals.get("errors") or 0, "files_touched": len(files),
        "outcome": session.get("outcome"), "map_json": json.dumps(data, separators=(",", ":"))
    }
    if item:
        for key_name, value in values.items():
            setattr(item, key_name, value)
    else:
        item = AgentPlaySession(**values)
        db.add(item)
    db.commit(); db.refresh(item)
    return {"id": item.id, "session_id": key, "updated": was_existing,
            "events": len(events), "files": len(files)}

@router.get("/agentplay/sessions")
def list_agentplay_sessions(project_id: int, db: Session = Depends(get_db)):
    if not db.get(Project, project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    rows = db.query(AgentPlaySession).filter_by(project_id=project_id).order_by(
        AgentPlaySession.imported_at.desc()).all()
    return [{"id": r.id, "session_id": r.session_key.split(":", 1)[-1],
             "agent_tool": r.agent_tool, "started_at": r.started_at,
             "duration_ms": r.duration_ms, "calls": r.calls, "errors": r.errors,
             "files_touched": r.files_touched, "outcome": r.outcome,
             "imported_at": r.imported_at} for r in rows]

@router.get("/agentplay/sessions/{record_id}")
def get_agentplay_session(record_id: int, db: Session = Depends(get_db)):
    item = db.get(AgentPlaySession, record_id)
    if not item:
        raise HTTPException(status_code=404, detail="AgentPlay session not found")
    return json.loads(item.map_json)
