from datetime import datetime
from pydantic import BaseModel, Field, ConfigDict

class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=150)
    description: str | None = None
    root_path: str | None = None

class ProjectUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=150)
    description: str | None = None
    root_path: str | None = None

class ProjectOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    description: str | None
    root_path: str | None
    created_at: datetime

class SessionCreate(BaseModel):
    project_id: int
    title: str = "Coding session"
    source: str = "manual_import"
    transcript: str | None = None
    summary: str | None = None
    started_at: datetime | None = None
    ended_at: datetime | None = None

class SessionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    project_id: int
    title: str
    source: str
    transcript: str | None
    summary: str | None
    started_at: datetime | None
    ended_at: datetime | None
    created_at: datetime

class DiagnoseRequest(BaseModel):
    project_id: int
    feature_id: int | None = None
    error_message: str = Field(min_length=1)
    logs: list[str] = Field(default_factory=list)
    stack_trace: str | None = None
    database_events: list[str] = Field(default_factory=list)
    source_files: list[str] = Field(default_factory=list)
    git_changes: list[str] = Field(default_factory=list)

class DiagnosisResult(BaseModel):
    likely_cause: str
    confidence: float | None = Field(default=None, ge=0, le=1)
    evidence: list[str] = Field(default_factory=list)
    structured_evidence: list[dict] = Field(default_factory=list)
    affected_files: list[str] = Field(default_factory=list)
    suggested_action: str | None = None
    diagnosis_source: str = "demo_fallback"
    what_happened: str | None = None
    why: str | None = None
    next_steps: list[str] = Field(default_factory=list)
    evidence_source_statuses: dict[str, str] = Field(default_factory=dict)

class ReportOut(BaseModel):
    id: int
    project_id: int
    error_message: str
    likely_cause: str
    confidence: float | None
    evidence: list[str]
    structured_evidence: list[dict] = Field(default_factory=list)
    affected_files: list[str]
    suggested_action: str | None
    diagnosis_source: str
    what_happened: str | None = None
    why: str | None = None
    next_steps: list[str] = Field(default_factory=list)
    evidence_source_statuses: dict[str, str] = Field(default_factory=dict)
    created_at: datetime

class FileChangeCreate(BaseModel):
    project_id: int
    file_path: str = Field(min_length=1, max_length=1000)
    change_type: str = "modified"
    summary: str | None = None
    feature_id: int | None = None

class FileChangeOut(BaseModel):
    id: int
    project_id: int
    file_path: str
    change_type: str
    summary: str | None
    feature_id: int | None = None
    created_at: datetime
    model_config = ConfigDict(from_attributes=True)

class FixCreate(BaseModel):
    project_id: int
    report_id: int | None = None
    decision_id: int | None = None
    description: str = Field(min_length=1)
    status: str = Field(default="suggested", pattern="^(suggested|applied|rejected)$")

class FixUpdate(BaseModel):
    status: str = Field(pattern="^(suggested|applied|rejected)$")

class FixOut(BaseModel):
    id: int
    project_id: int
    report_id: int | None
    decision_id: int | None = None
    description: str
    status: str
    created_at: datetime
    applied_at: datetime | None
    model_config = ConfigDict(from_attributes=True)


class ProjectPathUpdate(BaseModel):
    root_path: str = Field(min_length=1, max_length=1000)

class MonitorOut(BaseModel):
    project_id: int
    log_file: str
    log_lines_read: int
    database_file: str | None
    database_tables: list[str]
    git_available: bool
    git_changes: list[str]
    diagnosis_report_id: int | None
    message: str


class FeatureCreate(BaseModel):
    project_id: int
    name: str = Field(min_length=1, max_length=200)
    description: str | None = None
    status: str = Field(default="planned", pattern="^(planned|in_progress|done)$")


class FeatureUpdate(BaseModel):
    status: str = Field(pattern="^(planned|in_progress|done)$")


class FeatureOut(BaseModel):
    id: int
    project_id: int
    name: str
    description: str | None
    status: str
    created_at: datetime
    model_config = ConfigDict(from_attributes=True)


class DecisionCreate(BaseModel):
    project_id: int
    feature_id: int | None = None
    title: str = Field(min_length=1, max_length=200)
    rationale: str | None = None
    alternatives: str | None = None


class DecisionOut(BaseModel):
    id: int
    project_id: int
    feature_id: int | None = None
    title: str
    rationale: str | None
    alternatives: str | None
    created_at: datetime
    model_config = ConfigDict(from_attributes=True)
