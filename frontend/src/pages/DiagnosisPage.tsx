import { EmptyState } from "../components/EmptyState";
import type { Project } from "../types/api";

export function DiagnosisPage({ project }: { project: Project | null }) {
  if (!project) return <EmptyState title="No project selected" detail="Select a project to run a diagnosis." />;
  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Diagnosis</h2>
          <p className="card-sub">Project #{project.id} · {project.name}</p>
        </div>
        <span className="badge warn">PR-5</span>
      </div>
      <div className="panel-body">
        <EmptyState
          title="Diagnosis workflow coming in the next PR"
          detail="This page will submit to POST /api/diagnose and render likely cause, evidence, confidence, and suggested action."
        />
      </div>
    </div>
  );
}
