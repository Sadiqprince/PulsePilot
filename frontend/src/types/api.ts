export type Project = {
  id: number;
  name: string;
  description: string | null;
  root_path: string | null;
  created_at: string;
};

export type CodingSession = {
  id: number;
  project_id: number;
  title: string;
  source: string;
  transcript: string | null;
  summary: string | null;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
};

export type FileChange = {
  id: number;
  project_id: number;
  file_path: string;
  change_type: string;
  summary: string | null;
  created_at: string;
};

export type ErrorSummary = {
  id: number;
  project_id: number;
  error_message: string;
  likely_cause: string;
  confidence: number | null;
  created_at: string;
};

export type DiagnosisReport = {
  id: number;
  project_id: number;
  error_message: string;
  likely_cause: string;
  confidence: number | null;
  evidence: string[];
  affected_files: string[];
  suggested_action: string | null;
  diagnosis_source: string;
  what_happened?: string | null;
  why?: string | null;
  next_steps?: string[];
  evidence_source_statuses?: Record<string, string>;
  created_at: string;
};

export type DiagnoseRequest = {
  project_id: number;
  feature_id?: number | null;
  error_message: string;
  logs: string[];
  stack_trace?: string | null;
  database_events: string[];
  source_files: string[];
  git_changes: string[];
};

export type FixRecord = {
  id: number;
  project_id: number;
  report_id: number | null;
  description: string;
  status: "suggested" | "applied" | "rejected" | string;
  created_at: string;
  applied_at: string | null;
};

export type Repository = {
  id: number;
  project_id: number;
  name: string;
  local_path: string;
  remote_url: string | null;
  provider: string;
};

export type GitScan = {
  id: number;
  repository_id: number;
  repository: string | null;
  branch: string | null;
  head_commit: string | null;
  commit_subject: string | null;
  changed_count: number;
  staged_count: number;
  untracked_count: number;
  working_tree: Array<{ status: string; file: string }>;
  recent_commits: Array<{
    hash: string;
    short_hash: string;
    author: string;
    timestamp: string;
    subject: string;
  }>;
  scanned_at: string;
};

export type HistoryEvent = {
  type: string;
  id: number;
  title: string;
  summary: string | null;
  timestamp: string;
};

export type HistoryResponse = {
  project_id: number;
  events: HistoryEvent[];
};

export type GraphNode = {
  id: string;
  type: string;
  label: string;
  timestamp: string | null;
  properties: Record<string, unknown>;
};

export type GraphEdge = {
  id: string;
  source: string;
  target: string;
  relation: string;
};

export type GraphResponse = {
  project_id: number;
  graph_type: string;
  time_filters: { since: string | null; until: string | null };
  counts: { nodes: number; edges: number };
  nodes: GraphNode[];
  edges: GraphEdge[];
};

export type GraphTimelineEvent = {
  id: string;
  type: string;
  title: string;
  timestamp: string | null;
  properties: Record<string, unknown>;
};

export type GraphTimelineResponse = {
  project_id: number;
  count: number;
  events: GraphTimelineEvent[];
};

export type GraphSearchResponse = {
  project_id: number;
  query: string;
  node_type: string | null;
  count: number;
  results: GraphNode[];
};

export type GraphNodeDetail = {
  project_id: number;
  node: GraphNode;
  relationships: GraphEdge[];
  neighbors: GraphNode[];
};

export type MonitorResult = {
  project_id: number;
  log_file: string;
  log_lines_read: number;
  database_file: string | null;
  database_tables: string[];
  git_available: boolean;
  git_changes: string[];
  diagnosis_report_id: number | null;
  message: string;
};

export type FeatureItem = {
  id: number;
  project_id: number;
  name: string;
  description: string | null;
  status: "planned" | "in_progress" | "done";
  created_at: string;
};

export type DecisionRecord = {
  id: number;
  project_id: number;
  title: string;
  rationale: string | null;
  alternatives: string | null;
  created_at: string;
};

export type HandoffSummary = {
  project_id: number;
  project_name: string;
  counts: {
    features: number;
    decisions: number;
    fixes: number;
    diagnoses: number;
    files: number;
    sessions: number;
  };
  markdown: string;
};
