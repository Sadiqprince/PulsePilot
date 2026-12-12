from datetime import datetime, timezone
from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, Float
from sqlalchemy.orm import Mapped, mapped_column, relationship
from .database import Base

def utc_now():
    return datetime.now(timezone.utc)

class Project(Base):
    __tablename__ = "projects"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    root_path: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    sessions: Mapped[list["CodingSession"]] = relationship(back_populates="project", cascade="all, delete-orphan")
    reports: Mapped[list["DiagnosticReport"]] = relationship(back_populates="project", cascade="all, delete-orphan")
    file_changes: Mapped[list["FileChange"]] = relationship(cascade="all, delete-orphan")
    fixes: Mapped[list["FixRecord"]] = relationship(cascade="all, delete-orphan")
    repositories: Mapped[list["Repository"]] = relationship(cascade="all, delete-orphan")
    agentplay_sessions: Mapped[list["AgentPlaySession"]] = relationship(cascade="all, delete-orphan")
    features: Mapped[list["FeatureItem"]] = relationship(cascade="all, delete-orphan")
    decisions: Mapped[list["DecisionRecord"]] = relationship(cascade="all, delete-orphan")

class CodingSession(Base):
    __tablename__ = "coding_sessions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), index=True)
    title: Mapped[str] = mapped_column(String(200), default="Coding session")
    source: Mapped[str] = mapped_column(String(50), default="manual_import")
    transcript: Mapped[str | None] = mapped_column(Text, nullable=True)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    project: Mapped["Project"] = relationship(back_populates="sessions")

class DiagnosticReport(Base):
    __tablename__ = "diagnostic_reports"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), index=True)
    error_message: Mapped[str] = mapped_column(Text, nullable=False)
    likely_cause: Mapped[str] = mapped_column(Text, nullable=False)
    confidence: Mapped[float | None] = mapped_column(Float, nullable=True)
    evidence_json: Mapped[str] = mapped_column(Text, default="[]")
    affected_files_json: Mapped[str] = mapped_column(Text, default="[]")
    suggested_action: Mapped[str | None] = mapped_column(Text, nullable=True)
    diagnosis_source: Mapped[str] = mapped_column(String(50), default="demo_fallback")
    what_happened: Mapped[str | None] = mapped_column(Text, nullable=True)
    why: Mapped[str | None] = mapped_column(Text, nullable=True)
    next_steps_json: Mapped[str] = mapped_column(Text, default="[]")
    evidence_source_statuses_json: Mapped[str] = mapped_column(Text, default="{}")
    structured_evidence_json: Mapped[str] = mapped_column(Text, default="[]")
    feature_id: Mapped[int | None] = mapped_column(ForeignKey("features.id"), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    project: Mapped["Project"] = relationship(back_populates="reports")

class FileChange(Base):
    __tablename__ = "file_changes"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), index=True)
    file_path: Mapped[str] = mapped_column(String(1000), nullable=False)
    change_type: Mapped[str] = mapped_column(String(50), default="modified")
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    feature_id: Mapped[int | None] = mapped_column(ForeignKey("features.id"), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)

class FixRecord(Base):
    __tablename__ = "fixes"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), index=True)
    report_id: Mapped[int | None] = mapped_column(ForeignKey("diagnostic_reports.id"), nullable=True, index=True)
    decision_id: Mapped[int | None] = mapped_column(ForeignKey("decisions.id"), nullable=True, index=True)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(30), default="suggested")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Repository(Base):
    __tablename__ = "repositories"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), index=True)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    local_path: Mapped[str] = mapped_column(String(1000), nullable=False)
    remote_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    provider: Mapped[str] = mapped_column(String(50), default="git")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    scans: Mapped[list["GitScan"]] = relationship(cascade="all, delete-orphan")

class GitScan(Base):
    __tablename__ = "git_scans"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    repository_id: Mapped[int] = mapped_column(ForeignKey("repositories.id"), index=True)
    branch: Mapped[str | None] = mapped_column(String(255), nullable=True)
    head_commit: Mapped[str | None] = mapped_column(String(100), nullable=True)
    commit_subject: Mapped[str | None] = mapped_column(Text, nullable=True)
    changed_count: Mapped[int] = mapped_column(Integer, default=0)
    staged_count: Mapped[int] = mapped_column(Integer, default=0)
    untracked_count: Mapped[int] = mapped_column(Integer, default=0)
    status_json: Mapped[str] = mapped_column(Text, default="[]")
    commits_json: Mapped[str] = mapped_column(Text, default="[]")
    scanned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)

class AgentPlaySession(Base):
    __tablename__ = "agentplay_sessions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), index=True)
    session_key: Mapped[str] = mapped_column(String(500), nullable=False, unique=True)
    agent_tool: Mapped[str | None] = mapped_column(String(100), nullable=True)
    started_at: Mapped[str | None] = mapped_column(String(100), nullable=True)
    duration_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    calls: Mapped[int] = mapped_column(Integer, default=0)
    errors: Mapped[int] = mapped_column(Integer, default=0)
    files_touched: Mapped[int] = mapped_column(Integer, default=0)
    outcome: Mapped[str | None] = mapped_column(String(100), nullable=True)
    map_json: Mapped[str] = mapped_column(Text, nullable=False)
    imported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)


class FeatureItem(Base):
    __tablename__ = "features"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(30), default="planned")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)


class DecisionRecord(Base):
    __tablename__ = "decisions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), index=True)
    feature_id: Mapped[int | None] = mapped_column(ForeignKey("features.id"), nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    rationale: Mapped[str | None] = mapped_column(Text, nullable=True)
    alternatives: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)
