import { readFile, writeFile } from "node:fs/promises";
import { posix } from "node:path";
import { type Field, listFields, savePdf } from "./pdf-fields.js";
import { readPdf } from "../read-pdf.js";
import { getThreadId } from "../session.js";
import { store } from "../threads.js";
import { toAgentPath, toLocalPath } from "../workspace.js";
import type { Source } from "./schema.js";
import { type Section, splitIntoSections } from "./sections.js";

export type Decision =
  | {
      group: "answer";
      value: string;
      reason?: string;
      source?: Source;
    }
  | { group: "leave_blank"; reason: string }
  | { group: "ask_user"; question: string }
  | { group: "needs_other_section"; needs: string };

export type Form = {
  id: string;
  /** What createForm was given, to recognize the same form when an interrupted run resumes. */
  input: string;
  path: string;
  outputPath: string;
  fields: Map<string, Field>;
  sources: Map<string, string>;
  sections: Section[];
  decisions: Map<string, Decision>;
};

const OUTPUT_DIR = "/outputs";
const FORMS = ["forms"];

const loadedForms = new Map<string, Form[]>();

/**
 * The thread's forms. They are kept outside the agent's state, because subagents that run at the same
 * time edit the same form, and each one's work must survive if the others are interrupted.
 */
export async function getForms() {
  const threadId = getThreadId();
  if (!loadedForms.has(threadId)) {
    const saved = await store.get(FORMS, threadId);
    // Another caller may have loaded them while this one waited, and its copy may already have edits.
    if (!loadedForms.has(threadId)) {
      loadedForms.set(threadId, ((saved?.value.forms ?? []) as any[]).map(parseForm));
    }
  }
  return loadedForms.get(threadId)!;
}

// JSON has no maps, so they are saved as lists of entries.
async function storeForms() {
  const data = JSON.stringify(await getForms(), (_, value) => (value instanceof Map ? [...value] : value));
  await store.put(FORMS, getThreadId(), { forms: JSON.parse(data) });
}

const parseForm = (form: any): Form => ({
  ...form,
  fields: new Map(form.fields),
  sources: new Map(form.sources),
  decisions: new Map(form.decisions),
});

export async function getForm(id: string) {
  const form = (await getForms()).find((form) => form.id === id);
  // The id comes from the model.
  if (!form) throw new Error(`There is no form ${id}`);
  return form;
}

export const getSection = (form: Form, id: string) =>
  form.sections.find(({ fieldIds }) => fieldIds.includes(id))!;

let lastSave: Promise<unknown> = Promise.resolve();
const nextSaves = new Map<Form, { changes: Map<string, Decision>; done: Promise<void> }>();

/**
 * Record decisions and write them to the PDF. This is the only place that edits a PDF. It saves one at
 * a time, and edits made during a save share the next one. If a save fails, its edits are not kept.
 */
export function editForm(form: Form, changes: Map<string, Decision>) {
  const next = nextSaves.get(form);
  if (next) {
    for (const [id, decision] of changes) next.changes.set(id, decision);
    return next.done;
  }
  const allChanges = new Map(changes);
  const done = lastSave.then(async () => {
    nextSaves.delete(form);
    const before = form.decisions;
    form.decisions = new Map([...before, ...allChanges]);
    try {
      await savePdf(form.path, form.outputPath, answersByName(form));
      await writeFile(toLocalPath(notesPath(form)), JSON.stringify(describeNotes(form), null, 2));
    } catch (error) {
      form.decisions = before;
      throw error;
    }
    await storeForms();
  });
  nextSaves.set(form, { changes: allChanges, done });
  lastSave = done.catch(() => {});
  return done;
}

export const notesPath = (form: Form) => form.outputPath.replace(/\.pdf$/i, ".notes.json");

/** What was decided for every field and why, by section. Saved next to the filled PDF. */
export const describeNotes = (form: Form) => ({
  form: form.path,
  output: form.outputPath,
  sections: form.sections.map(({ title, fieldIds }) => ({
    title,
    fields: fieldIds.map((id) => {
      const { label, name, page, type } = form.fields.get(id)!;
      return { id, page, type, label: label || name, ...(form.decisions.get(id) ?? { group: "pending" }) };
    }),
  })),
});

function answersByName(form: Form) {
  const values: Record<string, string> = {};
  for (const [id, { name }] of form.fields) {
    const decision = form.decisions.get(id);
    if (decision?.group === "answer") values[name] = decision.value;
  }
  return values;
}

export const countAnswers = ({ decisions }: Form) =>
  [...decisions.values()].filter(({ group }) => group === "answer").length;

/** Start a form, or return the existing one if it was already started with the same input. */
export async function createForm(options: { path: string; sources: string[] }) {
  const forms = await getForms();
  const input = JSON.stringify(options);
  const existing = forms.find((form) => form.input === input);
  if (existing) return existing;

  const path = toAgentPath(options.path);
  const [fields, { blocks }, sources] = await Promise.all([
    listFields(path),
    readPdf(path),
    Promise.all(options.sources.map(readSource)),
  ]);
  const form: Form = {
    id: String(forms.length + 1),
    input,
    path,
    outputPath: posix.join(OUTPUT_DIR, posix.basename(path)),
    fields,
    sources: new Map(sources),
    sections: await splitIntoSections(blocks, fields),
    decisions: new Map(),
  };
  forms.push(form);
  await storeForms();
  return form;
}

async function readSource(source: string): Promise<[string, string]> {
  const text = /\.pdf$/i.test(source)
    ? (await readPdf(source)).text
    : await readFile(toLocalPath(source), "utf8");
  return [toAgentPath(source), text];
}
