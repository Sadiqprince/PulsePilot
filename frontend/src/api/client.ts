import type {
  CodingSession,
  DiagnosisReport,
  DiagnoseRequest,
  ErrorSummary,
  FixRecord,
  GraphNodeDetail,
  GraphResponse,
  GraphSearchResponse,
  GraphTimelineResponse,
  HistoryResponse,
  MonitorResult,
  Project,
  Repository,
  GitScan,
} from "../types/api";

const BASE_URL = (import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000").replace(/\/$/, "");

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

export const api = {
  baseUrl: BASE_URL,
  health: () => request<{ status: string }>("/health"),
  getProjects: () => request<Project[]>("/api/projects"),
  getProject: (id: number) => request<Project>(`/api/projects/${id}`),
  getSessions: (projectId: number) => request<CodingSession[]>(`/api/sessions?project_id=${projectId}`),
  getErrors: (projectId: number) => request<ErrorSummary[]>(`/api/errors?project_id=${projectId}`),
  getHistory: (projectId: number) => request<HistoryResponse>(`/api/history/${projectId}`),
  getRepositories: (projectId: number) => request<Repository[]>(`/api/repositories?project_id=${projectId}`),
  getGitScans: (projectId: number) => request<GitScan[]>(`/api/git-scans?project_id=${projectId}`),
  getFixes: (projectId: number) => request<FixRecord[]>(`/api/fixes?project_id=${projectId}`),
  getGraph: (projectId: number) => request<GraphResponse>(`/api/graph/${projectId}`),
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
  getReport: (reportId: number) => request<DiagnosisReport>(`/api/report/${reportId}`),
  monitor: (projectId: number) => request<MonitorResult>(`/api/monitor/${projectId}`, { method: "POST" }),
};
