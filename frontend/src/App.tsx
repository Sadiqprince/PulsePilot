import { useEffect, useMemo, useState } from "react";
import { Navigate, Route, Routes, useSearchParams } from "react-router-dom";
import { api } from "./api/client";
import { Layout } from "./components/Layout";
import { DashboardPage } from "./pages/DashboardPage";
import { GraphPage } from "./pages/GraphPage";
import { TimelinePage } from "./pages/TimelinePage";
import { DiagnosisPage } from "./pages/DiagnosisPage";
import { RepositoriesPage } from "./pages/RepositoriesPage";
import { MemoryPage } from "./pages/MemoryPage";
import type { Project } from "./types/api";

const PROJECT_KEY = "pulsepilot.selectedProjectId";

function readProjectParam(raw: string | null): number | null {
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function App() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [projectError, setProjectError] = useState<string | null>(null);
  const [backendStatus, setBackendStatus] = useState<"unknown" | "ok" | "down">("unknown");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [health, list] = await Promise.all([api.health().catch(() => null), api.getProjects()]);
        if (cancelled) return;
        setBackendStatus(health?.status === "ok" ? "ok" : "down");
        setProjects(list);
        setProjectError(null);
      } catch (e) {
        if (cancelled) return;
        setBackendStatus("down");
        setProjectError(e instanceof Error ? e.message : "Failed to load projects.");
        setProjects([]);
      } finally {
        if (!cancelled) setLoadingProjects(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const urlProjectId = readProjectParam(searchParams.get("project"));

  const selectedProjectId = useMemo(() => {
    if (projects.length === 0) return null;
    if (urlProjectId && projects.some((p) => p.id === urlProjectId)) return urlProjectId;
    const stored = readProjectParam(localStorage.getItem(PROJECT_KEY));
    if (stored && projects.some((p) => p.id === stored)) return stored;
    return projects[0].id;
  }, [projects, urlProjectId]);

  useEffect(() => {
    if (selectedProjectId) {
      localStorage.setItem(PROJECT_KEY, String(selectedProjectId));
      if (urlProjectId !== selectedProjectId) {
        const next = new URLSearchParams(searchParams);
        next.set("project", String(selectedProjectId));
        setSearchParams(next, { replace: true });
      }
    }
  }, [selectedProjectId, urlProjectId, searchParams, setSearchParams]);

  const selectedProject = useMemo(() => projects.find((p) => p.id === selectedProjectId) || null, [projects, selectedProjectId]);

  const retryProjects = () => {
    setLoadingProjects(true);
    setProjectError(null);
    setReloadKey((k) => k + 1);
  };

  const onSelectProject = (id: number) => {
    localStorage.setItem(PROJECT_KEY, String(id));
    const next = new URLSearchParams(searchParams);
    next.set("project", String(id));
    next.delete("node");
    next.delete("report");
    setSearchParams(next, { replace: true });
  };

  const handleProjectCreated = (project: Project) => {
    setProjects((prev) => {
      const exists = prev.some((p) => p.id === project.id);
      const next = exists ? prev.map((p) => (p.id === project.id ? project : p)) : [project, ...prev];
      return next.sort((a, b) => a.name.localeCompare(b.name));
    });
    localStorage.setItem(PROJECT_KEY, String(project.id));
    const next = new URLSearchParams(searchParams);
    next.set("project", String(project.id));
    next.delete("node");
    next.delete("report");
    setSearchParams(next, { replace: true });
    setBackendStatus("ok");
    setProjectError(null);
  };

  const handleProjectUpdated = (updated: Project) => {
    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  };

  const handleProjectDeleted = (deletedId: number) => {
    const remaining = projects.filter((p) => p.id !== deletedId);
    const nextId = remaining[0]?.id ?? null;
    setProjects(remaining);
    const nextParams = new URLSearchParams(searchParams);
    if (nextId) {
      localStorage.setItem(PROJECT_KEY, String(nextId));
      nextParams.set("project", String(nextId));
    } else {
      localStorage.removeItem(PROJECT_KEY);
      nextParams.delete("project");
    }
    nextParams.delete("node");
    nextParams.delete("report");
    setSearchParams(nextParams, { replace: true });
  };

  return (
    <Routes>
      <Route
        element={
          <Layout
            projects={projects}
            selectedProjectId={selectedProjectId}
            onSelectProject={onSelectProject}
            onProjectCreated={handleProjectCreated}
            onProjectUpdated={handleProjectUpdated}
            onProjectDeleted={handleProjectDeleted}
            loadingProjects={loadingProjects}
            apiBase={api.baseUrl}
            backendStatus={backendStatus}
          />
        }
      >
        <Route
          path="/"
          element={
            <DashboardPage
              project={selectedProject}
              loadingProjects={loadingProjects}
              projectError={projectError}
              backendStatus={backendStatus}
              onRetryProjects={retryProjects}
                onProjectCreated={handleProjectCreated}
            />
          }
        />
        <Route path="/graph" element={<GraphPage project={selectedProject} />} />
        <Route path="/timeline" element={<TimelinePage project={selectedProject} />} />
        <Route path="/diagnosis" element={<DiagnosisPage project={selectedProject} />} />
        <Route path="/memory" element={<MemoryPage project={selectedProject} />} />
        <Route path="/repositories" element={<RepositoriesPage project={selectedProject} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}


