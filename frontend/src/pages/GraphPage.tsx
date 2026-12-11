import { EmptyState } from "../components/EmptyState";
import type { Project } from "../types/api";

export function GraphPage({ project }: { project: Project | null }) {
  if (!project) return <EmptyState title="No project selected" detail="Select a project to view its knowledge graph." />;
  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Knowledge Graph</h2>
          <p className="card-sub">Project #{project.id} · {project.name}</p>
        </div>
        <span className="badge warn">PR-3</span>
      </div>
      <div className="panel-body">
        <EmptyState
          title="Graph view coming in the next PR"
          detail="This page will fetch /api/graph/{project_id}, render nodes/edges by type, and show node details on click."
        />
      </div>
    </div>
  );
}
