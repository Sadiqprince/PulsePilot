import { EmptyState } from "../components/EmptyState";
import type { Project } from "../types/api";

export function TimelinePage({ project }: { project: Project | null }) {
  if (!project) return <EmptyState title="No project selected" detail="Select a project to view the timeline." />;
  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Timeline</h2>
          <p className="card-sub">Project #{project.id} · {project.name}</p>
        </div>
        <span className="badge warn">PR-4</span>
      </div>
      <div className="panel-body">
        <EmptyState
          title="Timeline view coming in the next PR"
          detail="This page will fetch /api/graph/{project_id}/timeline and show chronological events with filters."
        />
      </div>
    </div>
  );
}
