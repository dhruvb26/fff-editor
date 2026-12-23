/**
 * Compares filled PDFs with the correct ones, field by field:
 *
 *   bun evals/score.ts [expected folder] [output folder] [blank folder]
 *
 * Without folders: evals/expected, workspace/outputs and workspace/forms. The output folder can hold
 * folders of PDFs instead, such as one per model, which are then compared.
 *
 * A field is right only if its value is exactly the expected one. Fields that the blank form already
 * fills, such as barcodes, are left out. Writes report.md and report.json into the output folder.
 */
import { $ } from "bun";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import type { Usage } from "./usage.js";

const projectDir = join(import.meta.dirname, "..");
const PYTHON = join(projectDir, ".venv", "bin", "python3");
const SCRIPT = join(projectDir, "skills", "pdf", "scripts", "form_fields.py");

type PdfField = { name: string; page: number; type: string; label: string; value: string };

async function readFields(path: string) {
  const output = await $`${PYTHON} ${SCRIPT} list ${path}`.text();
  const fields = output.trim().split("\n").map((line) => JSON.parse(line) as PdfField);
  return new Map(fields.map((field) => [field.name, field]));
}

export type Mismatch = {
  kind: "wrong" | "missing" | "extra";
  field: string;
  page: number;
  label: string;
  expected: string;
  actual: string;
};

/** DEFINITIONS below says what each count means. expectedFilled is correct + wrong + missing. */
export type Score = { expectedFilled: number; correct: number; wrong: number; missing: number; extra: number };

/** Each is between 0 and 1, or null when there is nothing to divide by. */
export type Metrics = { precision: number | null; recall: number | null; f1: number | null };

const COUNTS = ["expectedFilled", "correct", "wrong", "missing", "extra"] as const;
const emptyScore = (): Score => ({ expectedFilled: 0, correct: 0, wrong: 0, missing: 0, extra: 0 });

function addScores(scores: Score[]) {
  const total = emptyScore();
  for (const score of scores) for (const key of COUNTS) total[key] += score[key];
  return total;
}

const ratio = (part: number, whole: number) => (whole ? part / whole : null);

export function metrics({ correct, wrong, missing, extra }: Score): Metrics {
  return {
    precision: ratio(correct, correct + wrong + extra),
    recall: ratio(correct, correct + wrong + missing),
    // The harmonic mean of the two, written so that it is 0, not null, when nothing was filled.
    f1: ratio(2 * correct, 2 * correct + 2 * wrong + missing + extra),
  };
}

/** A form with no output PDF is scored as if every field was left blank. */
async function scoreForm(expectedPath: string, outputPath: string | undefined, blankPath: string | undefined) {
  const [expected, actual, blank] = await Promise.all([
    readFields(expectedPath),
    outputPath ? readFields(outputPath) : undefined,
    blankPath ? readFields(blankPath) : undefined,
  ]);
  const score = emptyScore();
  const mismatches: Mismatch[] = [];
  for (const [name, { type, value: want, page, label }] of expected) {
    // Text, checkboxes and choices. Not signatures, and not what the blank form already had.
    if (!["text", "button", "choice"].includes(type) || blank?.get(name)?.value) continue;
    const got = actual?.get(name)?.value ?? "";
    if (want) score.expectedFilled++;
    if (want === got) {
      if (want) score.correct++;
      continue;
    }
    const kind = !want ? "extra" : !got ? "missing" : "wrong";
    score[kind]++;
    mismatches.push({ kind, field: name, page, label, expected: want, actual: got });
  }
  return { score, mismatches };
}

export type FormRow = Score & Metrics & { form: string; hasOutput: boolean; mismatches: Mismatch[] };
export type ModelRow = Score & Metrics & {
  /** The folder its PDFs are in, such as openai/gpt-6.2-sol. */
  model: string;
  perfectForms: number;
  noOutput: number;
  /** Only if usage.ts was run for this folder. */
  usage?: Usage;
  forms: FormRow[];
};
export type Report = { run: string; forms: string[]; models: ModelRow[] };

export const isPerfect = (row: FormRow) => row.hasOutput && row.wrong + row.missing + row.extra === 0;
const duration = (seconds: number) => `${Math.floor(seconds / 60)}m ${String(Math.round(seconds % 60)).padStart(2, "0")}s`;
export const percent = (value: number | null) => (value === null ? "n/a" : `${(100 * value).toFixed(1)}%`);

const DEFINITIONS = [
  "Correct: fields filled with exactly the expected value.",
  "Wrong: fields the expected PDF fills, filled with another value.",
  "Missing: fields the expected PDF fills, left blank.",
  "Extra: fields filled though the expected PDF leaves them blank.",
  "Precision: of the fields the model filled, the share that are correct. correct / (correct + wrong + extra).",
  "Recall: of the fields the expected PDF fills, the share that are correct. correct / (correct + wrong + missing).",
  "F1: the harmonic mean of precision and recall. It is 0 when the model filled nothing.",
  "Perfect forms: forms with no wrong, missing or extra field.",
  "No output: forms that saved no PDF. All their expected fields count as missing.",
];

function renderMarkdown({ run, forms, models }: Report) {
  const table = (head: string[], rows: (string | number)[][]) => [
    `| ${head.join(" | ")} |`,
    `| ${head.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
  ];
  return [
    `# Eval ${run}`,
    "",
    `Strict: a field counts only if its value is exactly the expected one.`,
    "The counts are summed over all forms, and the scores are worked out from those sums.",
    "",
    ...table(
      ["Model", "Precision", "Recall", "F1", "Correct", "Wrong", "Missing", "Extra", "Perfect forms", "No output"],
      models.map((row) => [
        row.model,
        percent(row.precision),
        percent(row.recall),
        percent(row.f1),
        `${row.correct}/${row.expectedFilled}`,
        row.wrong,
        row.missing,
        row.extra,
        `${row.perfectForms}/${row.forms.length}`,
        row.noOutput,
      ]),
    ),
    "",
    ...DEFINITIONS.map((line) => `- ${line}`),
    ...(models.some(({ usage }) => usage)
      ? [
          "",
          "## Cost and time",
          "",
          ...table(
            ["Model", "Cost", "Time, added up", "Longest turn", "Turns", "Tokens in", "Tokens out"],
            models.map(({ model, usage }) =>
              usage
                ? [
                    model,
                    `$${usage.cost.toFixed(2)}`,
                    duration(usage.seconds),
                    duration(usage.longestSeconds),
                    usage.traces,
                    `${(usage.inputTokens / 1e6).toFixed(2)}M`,
                    `${(usage.outputTokens / 1e6).toFixed(2)}M`,
                  ]
                : [model, "n/a", "n/a", "n/a", "n/a", "n/a", "n/a"],
            ),
          ),
          "",
          "- From the LangSmith traces of the turns that filled these forms, with every model call in them.",
          "- Cost: tokens at OpenRouter's list prices, so before any discount for cached input. Reading the PDFs is not included.",
          "- Time, added up: the length of every turn. Turns that ran at the same time took less than this together.",
        ]
      : []),
    "",
    "## F1 by form",
    "",
    "Each cell: F1 (correct/expected, wrong, extra).",
    "",
    ...table(
      ["Form", ...models.map(({ model }) => model)],
      forms.map((form, index) => [
        form,
        ...models.map((row) => {
          const cell = row.forms[index]!;
          const counts = `${cell.correct}/${cell.expectedFilled}, ${cell.wrong} wrong, ${cell.extra} extra`;
          return `${percent(cell.f1)} (${counts})${cell.hasOutput ? "" : " no output"}`;
        }),
      ]),
    ),
    "",
    "Every mismatch is in report.json. Draw the graph with evals/graph.py.",
    "",
  ].join("\n");
}

const listPdfs = (dir: string) => readdirSync(dir).filter((name) => /\.pdf$/i.test(name)).sort();

/** The folders that hold PDFs: the output folder itself, or the folders in it, at any depth. */
export function findOutputFolders(dir: string): string[] {
  if (listPdfs(dir).length > 0) return [dir];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => findOutputFolders(join(dir, entry.name)))
    .sort();
}

export async function scoreFolders(expectedDir: string, outputDir: string, blankDir?: string) {
  const forms = listPdfs(expectedDir);
  const models: ModelRow[] = [];
  for (const folder of findOutputFolders(outputDir)) {
    const rows = await Promise.all(
      forms.map(async (form): Promise<FormRow> => {
        const outputPath = existsSync(join(folder, form)) ? join(folder, form) : undefined;
        const blankPath = blankDir && join(blankDir, form);
        const { score, mismatches } = await scoreForm(join(expectedDir, form), outputPath, blankPath);
        return { form, ...score, ...metrics(score), hasOutput: outputPath !== undefined, mismatches };
      }),
    );
    const total = addScores(rows);
    const usageFile = join(folder, "usage.json");
    models.push({
      model: relative(outputDir, folder) || basename(resolve(outputDir)),
      ...total,
      ...metrics(total),
      perfectForms: rows.filter(isPerfect).length,
      noOutput: rows.filter(({ hasOutput }) => !hasOutput).length,
      ...(existsSync(usageFile) && { usage: JSON.parse(readFileSync(usageFile, "utf8")) as Usage }),
      forms: rows,
    });
  }

  const report: Report = { run: basename(resolve(outputDir)), forms, models };
  const markdown = renderMarkdown(report);
  writeFileSync(join(outputDir, "report.md"), markdown);
  writeFileSync(join(outputDir, "report.json"), JSON.stringify(report, null, 2));
  return markdown;
}

if (import.meta.main) {
  const evalsDir = import.meta.dirname;
  const [
    expectedDir = join(evalsDir, "expected"),
    outputDir = join(projectDir, "workspace", "outputs"),
    blankDir = process.argv.length > 2 ? undefined : join(projectDir, "workspace", "forms"),
  ] = process.argv.slice(2);
  console.log(await scoreFolders(expectedDir, outputDir, blankDir));
}
