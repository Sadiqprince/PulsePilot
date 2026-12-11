import { NavLink, Outlet, useLocation } from "react-router-dom";
import type { Project } from "../types/api";

type Props = {
  projects: Project[];
  selectedProjectId: number | null;
  onSelectProject: (id: number) => void;
  loadingProjects: boolean;
  apiBase: string;
  backendStatus: "unknown" | "ok" | "down";
};

const navItems = [
  { to: "/", label: "Dashboard", end: true },
  { to: "/graph", label: "Knowledge Graph" },
  { to: "/timeline", label: "Timeline" },
  { to: "/diagnosis", label: "Diagnosis" },
  { to: "/repositories", label: "Repositories" },
];

function titleForPath(pathname: string): { title: string; sub: string } {
  if (pathname.startsWith("/graph")) return { title: "Knowledge Graph", sub: "Explore relationships across project memory and activity." };
  if (pathname.startsWith("/timeline")) return { title: "Timeline", sub: "Chronological development and diagnostic events." };
  if (pathname.startsWith("/diagnosis")) return { title: "Diagnosis", sub: "Submit errors and inspect root-cause evidence." };
  if (pathname.startsWith("/repositories")) return { title: "Repositories", sub: "Connected repositories and latest scan state." };
  return { title: "Dashboard", sub: "Project overview, recent diagnoses, and activity." };
}

export function Layout({ projects, selectedProjectId, onSelectProject, loadingProjects, apiBase, backendStatus }: Props) {
  const location = useLocation();
  const { title, sub } = titleForPath(location.pathname);
  const selected = projects.find((p) => p.id === selectedProjectId) || null;
  const apiBadge = backendStatus === "ok" ? { cls: "badge ok", text: "API connected" } : backendStatus === "down" ? { cls: "badge err", text: "API unreachable" } : { cls: "badge", text: "API status unknown" };
  const search = location.search;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true" />
          <div>
            <div className="brand-name">PulsePilot</div>
            <span className="brand-sub">PROJECT MEMORY / DIAGNOSTICS</span>
          </div>
        </div>

        <nav className="nav" aria-label="Primary">
          <div className="nav-section">Workspace</div>
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={{ pathname: item.to, search }}
              end={item.end}
              className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
            >
              <span className="nav-dot" aria-hidden="true" />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div style={{ marginBottom: 6 }}>Backend</div>
          <code>{apiBase}</code>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="topbar-left">
            <div>
              <h1 className="page-title">{title}</h1>
              <p className="page-sub">{sub}</p>
            </div>
          </div>
          <div className="topbar-right">
            <span className={apiBadge.cls}>{apiBadge.text}</span>
            <div className="project-select-wrap">
              <label htmlFor="project-select">Project</label>
              <select
                id="project-select"
                className="select"
                value={selectedProjectId ?? ""}
                onChange={(e) => onSelectProject(Number(e.target.value))}
                disabled={loadingProjects || projects.length === 0}
              >
                {projects.length === 0 ? (
                  <option value="">{loadingProjects ? "Loading projects..." : "No projects found"}</option>
                ) : (
                  projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (#{p.id})
                    </option>
                  ))
                )}
              </select>
            </div>
            {selected?.root_path ? <span className="badge info mono" title={selected.root_path}>root configured</span> : <span className="badge">no root path</span>}
          </div>
        </header>

        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
