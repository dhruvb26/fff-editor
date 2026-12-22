import { join } from "node:path";
import { PYTHON, SKILLS_DIR } from "../backend.js";
import { toLocalPath } from "../workspace.js";

const SCRIPT = join(SKILLS_DIR, "pdf", "scripts", "form_fields.py");

export type Field = {
  name: string;
  page: number;
  type: "text" | "button" | "choice" | "signature" | "unknown";
  label: string;
  value: string;
  /** Fractions of the page, from its top left. */
  position: { left: number; top: number; width: number; height: number };
  options?: string[];
  custom_value_allowed?: boolean;
  max_length?: number;
  read_only?: boolean;
};

async function runScript(args: string[], input = "") {
  const script = Bun.spawn([PYTHON, SCRIPT, ...args], {
    stdin: new Blob([input]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [output, errors, exitCode] = await Promise.all([
    new Response(script.stdout).text(),
    new Response(script.stderr).text(),
    script.exited,
  ]);
  if (exitCode !== 0) throw new Error(errors.trim() || `form_fields.py failed: ${exitCode}`);
  return output.trim();
}

/** The fields the agent may fill, by short id. Models often miscopy the long names in the PDF. */
export async function listFields(path: string): Promise<Map<string, Field>> {
  const output = await runScript(["list", toLocalPath(path)]);
  const fields = output.split("\n").map((line) => JSON.parse(line) as Field);
  const fillable = fields.filter(
    ({ type, read_only, value }) =>
      (type === "text" || type === "button" || type === "choice") && !(read_only && value),
  );
  return new Map(fillable.map((field, index) => [`f${index + 1}`, field]));
}

export const savePdf = (path: string, outputPath: string, values: Record<string, string>) =>
  runScript(["fill", toLocalPath(path), toLocalPath(outputPath)], JSON.stringify(values));

export function describeField(id: string, field: Field) {
  const details = [
    `page ${field.page}`,
    field.type === "button" ? "checkbox" : field.type,
    field.options && `options: ${JSON.stringify(field.options)}`,
    field.max_length && `max ${field.max_length} characters`,
    field.read_only && "locked: the form fills or unlocks this from another answer, which does not happen here, so answer it like any other field",
  ].filter(Boolean);
  return `${id} (${details.join("; ")}): ${field.label || field.name}`;
}
