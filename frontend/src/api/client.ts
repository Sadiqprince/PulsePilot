import type {
  CodingSession,
  DecisionRecord,
  DiagnoseRequest,
  DiagnosisReport,
  ErrorSummary,
  FeatureItem,
  FixRecord,
  GraphNodeDetail,
  GraphResponse,
  GraphSearchResponse,
  GraphTimelineResponse,
  HandoffSummary,
  HistoryResponse,
  MonitorResult,
  Project,
  Repository,
  GitScan,
} from "../types/api";

const BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ?? (import.meta.env.PROD ? "" : "http://127.0.0.1:8000")
).replace(/\/$/, "");

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") detail = body.detail;
      else if (body?.detail) detail = JSON.stringify(body.detail);
    } catch {
      // ignore parse errors
    }
    throw new ApiError(res.status, detail);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export type ScanRepositoryResult = {
  repository_id: number;
  repository: string;
  local_path: string;
  remote_url: string | null;
  branch: string | null;
  head_commit: string | null;
  commit_subject: string | null;
  changed_count: number;
  staged_count: number;
  untracked_count: number;
  working_tree: Array<{ status: string; file: string }>;
  recent_commits: Array<{ hash: string; short_hash: string; author: string; timestamp: string; subject: string }>;
  scan_id: number;
};

export type ScanAllResult = {
  project_id: number;
  scanned: number;
  failed: number;
  results: ScanRepositoryResult[];
  failures: Array<{ repository_id: number; repository: string; status_code: number; error: string }>;
};

export const api = {
  baseUrl: BASE_URL,
  health: () => request<{ status: string }>("/health"),
  getProjects: () => request<Project[]>("/api/projects"),
  createProject: (payload: { name: string; description?: string | null; root_path?: string | null }) =>
    request<Project>("/api/projects", { method: "POST", body: JSON.stringify(payload) }),
  updateProject: (id: number, payload: { name?: string; description?: string | null; root_path?: string | null }) =>
    request<Project>(`/api/projects/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteProject: (id: number) =>
    request<{ deleted: boolean; id: number }>(`/api/projects/${id}`, { method: "DELETE" }),
  createRepository: (payload: { project_id: number; name: string; local_path: string; remote_url?: string | null }) =>
    request<{ id: number; project_id: number; name: string; local_path: string; remote_url: string | null; message?: string }>("/api/repositories", { method: "POST", body: JSON.stringify(payload) }),
  getProject: (id: number) => request<Project>(`/api/projects/${id}`),
  getSessions: (projectId: number) => request<CodingSession[]>(`/api/sessions?project_id=${projectId}`),
  createSession: (payload: { project_id: number; title: string; source?: string; summary?: string | null; transcript?: string | null }) =>
    request<CodingSession>("/api/sessions", { method: "POST", body: JSON.stringify(payload) }),
  getErrors: (projectId: number) => request<ErrorSummary[]>(`/api/errors?project_id=${projectId}`),
  getHistory: (projectId: number) => request<HistoryResponse>(`/api/history/${projectId}`),
  getRepositories: (projectId: number) => request<Repository[]>(`/api/repositories?project_id=${projectId}`),
  getGitScans: (projectId: number) => request<GitScan[]>(`/api/git-scans?project_id=${projectId}`),
  scanRepository: (repoId: number) => request<ScanRepositoryResult>(`/api/repositories/${repoId}/scan`, { method: "POST" }),
  scanAll: (projectId: number) => request<ScanAllResult>(`/api/projects/${projectId}/scan-all`, { method: "POST" }),
  getFixes: (projectId: number) => request<FixRecord[]>(`/api/fixes?project_id=${projectId}`),
  createFix: (payload: { project_id: number; report_id?: number | null; description: string; status?: "suggested" | "applied" | "rejected" }) =>
    request<FixRecord>("/api/fixes", { method: "POST", body: JSON.stringify(payload) }),
  updateFix: (fixId: number, status: "suggested" | "applied" | "rejected") =>
    request<FixRecord>(`/api/fixes/${fixId}`, { method: "PATCH", body: JSON.stringify({ status }) }),
  getFeatures: (projectId: number) => request<FeatureItem[]>(`/api/features?project_id=${projectId}`),
  createFeature: (payload: { project_id: number; name: string; description?: string | null; status?: "planned" | "in_progress" | "done" }) =>
    request<FeatureItem>("/api/features", { method: "POST", body: JSON.stringify(payload) }),
  updateFeature: (featureId: number, status: "planned" | "in_progress" | "done") =>
    request<FeatureItem>(`/api/features/${featureId}`, { method: "PATCH", body: JSON.stringify({ status }) }),
  getDecisions: (projectId: number) => request<DecisionRecord[]>(`/api/decisions?project_id=${projectId}`),
  createDecision: (payload: { project_id: number; title: string; rationale?: string | null; alternatives?: string | null }) =>
    request<DecisionRecord>("/api/decisions", { method: "POST", body: JSON.stringify(payload) }),
  createFileChange: (payload: { project_id: number; file_path: string; change_type?: string; summary?: string | null; feature_id?: number | null }) =>
    request<{ id: number; project_id: number; file_path: string; change_type: string; summary: string | null; created_at: string }>("/api/files", { method: "POST", body: JSON.stringify(payload) }),
  getHandoff: (projectId: number) => request<HandoffSummary>(`/api/projects/${projectId}/handoff`),
  getGraph: (projectId: number) => request<GraphResponse>(`/api/graph/${projectId}`),
  getCortexViz: (projectId: number) =>
    request<{
      schema: string;
      read_only: boolean;
      consolidation: {
        total_nodes: number;
        total_edges: number;
        applied_fixes: number;
        pending_fixes: number;
        completed_features: number;
        diagnosed_errors: number;
      };
    }>(`/api/graph/${projectId}/cortexviz`),
  getGraphTimeline: (projectId: number) => request<GraphTimelineResponse>(`/api/graph/${projectId}/timeline`),
  searchGraph: (projectId: number, q: string, nodeType?: string) => {
    const params = new URLSearchParams({ q });
    if (nodeType) params.set("node_type", nodeType);
    return request<GraphSearchResponse>(`/api/graph/${projectId}/search?${params.toString()}`);
  },
  getGraphNode: (projectId: number, nodeId: string) =>
    request<GraphNodeDetail>(`/api/graph/${projectId}/nodes/${encodeURIComponent(nodeId)}`),
  diagnose: (payload: DiagnoseRequest) =>
    request<DiagnosisReport>("/api/diagnose", { method: "POST", body: JSON.stringify(payload) }),
  getDiagnosisEngines: () =>
    request<{ langgraph: boolean; groq: boolean; groq_model: string; huggingface: boolean; hf_model: string; jev_ai: boolean; jev_model: string; gemini: boolean; openai: boolean; llm_model: string | null }>("/api/diagnose/engines"),
  getReport: (reportId: number) => request<DiagnosisReport>(`/api/report/${reportId}`),
  monitor: (projectId: number) => request<MonitorResult>(`/api/monitor/${projectId}`, { method: "POST" }),
  uploadProjectArchive: async (projectId: number, file: File) => {
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${BASE_URL}/api/projects/${projectId}/upload-archive`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) {
      let detail = `Upload failed (${res.status})`;
      try {
        const body = await res.json();
        detail = typeof body?.detail === "string" ? body.detail : detail;
      } catch {
        // ignore
      }
      throw new ApiError(res.status, detail);
    }
    return (await res.json()) as {
      project_id: number;
      indexed_files: number;
      log_files_found: number;
      log_lines_read: number;
      database_tables: string[];
      diagnosis_report_id: number | null;
      message: string;
    };
  },
  uploadProjectFiles: (projectId: number, files: Array<{ path: string; content: string }>) =>
    request<{
      project_id: number;
      indexed_files: number;
      log_files_found: number;
      log_lines_read: number;
      database_tables: string[];
      diagnosis_report_id: number | null;
      message: string;
    }>(`/api/projects/${projectId}/upload-files`, {
      method: "POST",
      body: JSON.stringify({ files }),
    }),
};

