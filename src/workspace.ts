import { join, posix } from "node:path";

export const projectDir = join(import.meta.dirname, "..");

export const workspaceDir = join(projectDir, "workspace");

/** The agent sees the workspace as /, so "context/a.pdf" and "/context/a.pdf" are the same file. */
export const toAgentPath = (path: string) => posix.resolve("/", path);

export const toLocalPath = (path: string) => join(workspaceDir, toAgentPath(path));
