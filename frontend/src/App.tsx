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
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(() => {
    const fromUrl = readProjectParam(new URLSearchParams(window.location.search).get("project"));
    if (fromUrl) return fromUrl;
    const raw = localStorage.getItem(PROJECT_KEY);
    return readProjectParam(raw);
  });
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
        setSelectedProjectId((prev) => {
          if (prev && list.some((p) => p.id === prev)) return prev;
          return list[0]?.id ?? null;
        });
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

  useEffect(() => {
    if (selectedProjectId) localStorage.setItem(PROJECT_KEY, String(selectedProjectId));
  }, [selectedProjectId]);

  // Sync selected project into URL (preserve other params like node/report)
  useEffect(() => {
    const current = readProjectParam(searchParams.get("project"));
    if (selectedProjectId && current !== selectedProjectId) {
      const next = new URLSearchParams(searchParams);
      next.set("project", String(selectedProjectId));
      setSearchParams(next, { replace: true });
    }
  }, [selectedProjectId, searchParams, setSearchParams]);

  // If URL project param changes (deep link / nav), adopt it
  useEffect(() => {
    const fromUrl = readProjectParam(searchParams.get("project"));
    if (fromUrl && fromUrl !== selectedProjectId && projects.some((p) => p.id === fromUrl)) {
      setSelectedProjectId(fromUrl); // eslint-disable-line react-hooks/set-state-in-effect
    }
  }, [searchParams, projects, selectedProjectId]);

  const selectedProject = useMemo(() => projects.find((p) => p.id === selectedProjectId) || null, [projects, selectedProjectId]);

  const retryProjects = () => {
    setLoadingProjects(true);
    setProjectError(null);
    setReloadKey((k) => k + 1);
  };

  const onSelectProject = (id: number) => {
    setSelectedProjectId(id);
    const next = new URLSearchParams(searchParams);
    next.set("project", String(id));
    // project switch invalidates node/report context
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
    setSelectedProjectId(project.id);
    const next = new URLSearchParams(searchParams);
    next.set("project", String(project.id));
    next.delete("node");
    next.delete("report");
    setSearchParams(next, { replace: true });
    setBackendStatus("ok");
    setProjectError(null);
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


