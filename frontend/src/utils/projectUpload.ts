import { api } from "../api/client";

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".venv",
  "venv",
  "__pycache__",
  "dist",
  "build",
  ".next",
]);

const ALLOWED_EXTS = new Set([
  ".py",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".json",
  ".sql",
  ".md",
  ".log",
  ".txt",
  ".yml",
  ".yaml",
]);

export async function extractFolderFiles(fileList: FileList) {
  const selected: Array<{ path: string; content: string }> = [];
  for (const file of Array.from(fileList)) {
    if (selected.length >= 120) break;
    const rel = (file.webkitRelativePath || file.name).replace(/\\/g, "/");
    const parts = rel.split("/");
    if (parts.some((p) => SKIP_DIRS.has(p))) continue;
    const dotIdx = rel.lastIndexOf(".");
    const ext = dotIdx >= 0 ? rel.slice(dotIdx).toLowerCase() : "";
    if (!ALLOWED_EXTS.has(ext) || file.size > 200_000) continue;
    const content = await file.text();
    selected.push({ path: rel, content });
  }
  return selected;
}

export async function uploadAttachedProjectSource(
  projectId: number,
  archiveFile: File | null,
  folderFiles: Array<{ path: string; content: string }>,
) {
  if (archiveFile) {
    return api.uploadProjectArchive(projectId, archiveFile);
  }
  if (folderFiles.length > 0) {
    return api.uploadProjectFiles(projectId, folderFiles);
  }
  return null;
}
