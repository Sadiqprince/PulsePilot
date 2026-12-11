import { EmptyState } from "../components/EmptyState";
import type { Project } from "../types/api";

export function RepositoriesPage({ project }: { project: Project | null }) {
  if (!project) return <EmptyState title="No project selected" detail="Select a project to view repositories." />;
  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Repositories</h2>
          <p className="card-sub">Project #{project.id} · {project.name}</p>
        </div>
        <span className="badge warn">PR-6</span>
      </div>
      <div className="panel-body">
        <EmptyState
          title="Repositories view coming in the next PR"
          detail="This page will list /api/repositories and show branch/latest commit/scan status from /api/git-scans."
        />
      </div>
    </div>
  );
}
