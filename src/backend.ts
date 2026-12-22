import { mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { CompositeBackend, FilesystemBackend, LocalShellBackend } from "deepagents";
import { projectDir, workspaceDir } from "./workspace.js";

export const SKILLS_DIR = join(projectDir, "skills");
const VENV_DIR = join(projectDir, ".venv");
export const PYTHON = join(VENV_DIR, "bin", "python3");

mkdirSync(workspaceDir, { recursive: true });

/** Commands get only these variables, so they cannot see API keys. */
const env = {
  PATH: [join(VENV_DIR, "bin"), process.env.PATH].join(delimiter),
  HOME: homedir(),
};

const workspace = await LocalShellBackend.create({
  rootDir: workspaceDir,
  virtualMode: true,
  env,
  timeout: 30,
});

/** File tools cannot leave the workspace, but the shell can, so block it from the home folder. */
if (process.platform === "darwin") {
  const folder = (path: string) => `(subpath ${JSON.stringify(realpathSync(path))})`;
  const profile = [
    "(version 1)",
    "(allow default)",
    `(deny file-read* file-write* ${folder(homedir())})`,
    `(allow file-read-metadata ${folder(homedir())})`,
    `(allow file-read* ${folder(SKILLS_DIR)} ${folder(VENV_DIR)})`,
    `(allow file-read* file-write* ${folder(workspaceDir)})`,
  ].join("");
  const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
  const execute = workspace.execute.bind(workspace);
  workspace.execute = (command) =>
    execute(`/usr/bin/sandbox-exec -p ${quote(profile)} /bin/sh -c ${quote(command)}`);
}

export const backend = new CompositeBackend(workspace, {
  "/skills/": new FilesystemBackend({ rootDir: SKILLS_DIR, virtualMode: true }),
});
