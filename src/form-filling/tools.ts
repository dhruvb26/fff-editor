import { tool } from "langchain";
import { z } from "zod";
import { emitThreadEvent } from "../events.js";
import { fillSection, findUndecided, type Task } from "./fill-section.js";
import { countAnswers, createForm, type Decision, type Form, getForm, getSection } from "./form.js";
import { describeField } from "./pdf-fields.js";
import type { Section } from "./sections.js";

/** After an interruption this runs again with the same input, and skips the sections that are done. */
export const fillForm = tool(
  async ({ path, sources }, { signal }) => {
    const form = await createForm({ path, sources });
    const errors = await runTasks(
      form,
      form.sections.map((section) => ({ section, isLinked: false })),
      signal,
    );

    const waiting = [...form.decisions.keys()].filter(
      (id) => form.decisions.get(id)!.group === "needs_other_section",
    );
    if (waiting.length > 0) {
      const texts = new Set(waiting.map((id) => getSection(form, id).text));
      const section: Section = {
        title: "Fields that depend on other sections",
        text: [...texts].join("\n\n"),
        fieldIds: waiting,
      };
      errors.push(...(await runTasks(form, [{ section, isLinked: true }], signal)));
    }
    return describeResult(form, errors);
  },
  {
    name: "fill_form",
    description:
      "Fill a blank form and save the PDF in /outputs, under the form's file name. Splits the form into sections, and a subagent fills each one from the sources.",
    schema: z.object({
      path: z.string(),
      sources: z.array(z.string()).describe("Every file that may hold answers"),
    }),
  },
);

export const listFormFields = tool(
  async ({ form_id }) => {
    const form = await getForm(form_id);
    return [...form.fields]
      .map(([id, field]) => {
        const decision = form.decisions.get(id);
        const value = decision?.group === "answer" ? JSON.stringify(decision.value) : "blank";
        return `${describeField(id, field)} = ${value}`;
      })
      .join("\n");
  },
  {
    name: "list_form_fields",
    description: "List every field of a form that fill_form started, with its id and value.",
    schema: z.object({ form_id: z.string() }),
  },
);

/** Fill the sections at the same time, each up to twice. Returns why any of them is still not done. */
async function runTasks(form: Form, tasks: Task[], signal?: AbortSignal) {
  const isDone = (task: Task) => findUndecided(form, task).length === 0;
  const errors = await Promise.all(
    tasks.map(async (task) => {
      let reason = "";
      const report = (status: "running" | "done" | "failed") =>
        emitThreadEvent({
          type: "section",
          title: task.section.title,
          status,
          ...(status === "failed" && { error: reason }),
        });
      if (!isDone(task)) report("running");
      for (let attempt = 0; attempt < 2 && !isDone(task); attempt++) {
        try {
          await fillSection(form, task, signal);
          reason = "The subagent gave up";
        } catch (error) {
          // The user stopped the run, so leave the rest for when it resumes.
          if (signal?.aborted) throw error;
          reason = error instanceof Error ? error.message : String(error);
        }
      }
      report(isDone(task) ? "done" : "failed");
      return isDone(task) ? [] : [`${task.section.title}: ${reason}`];
    }),
  );
  return errors.flat();
}

function describeResult(form: Form, errors: string[]) {
  if (form.decisions.size === 0) {
    throw new Error(`Every section failed, so nothing was saved.\n${errors.join("\n")}`);
  }

  const questions = new Map<string, string[]>();
  const blanks = new Map<string, string[]>();
  for (const [id, field] of form.fields) {
    const decision = form.decisions.get(id);
    if (decision?.group === "answer") continue;
    const list = decision?.group === "ask_user" ? questions : blanks;
    const key = explain(decision);
    list.set(key, [...(list.get(key) ?? []), `${id} (page ${field.page}): ${field.label || field.name}`]);
  }
  return [
    `Saved ${form.outputPath}, with ${countAnswers(form)} of ${form.fields.size} fields filled. Its form_id is ${form.id}.`,
    ...(errors.length > 0 ? [`# Sections that failed\n\n- ${errors.join("\n- ")}`] : []),
    `# Questions for the user\n\n${describeGroups(questions)}`,
    `# Left blank\n\n${describeGroups(blanks)}`,
    "Every answer was already checked against the sources, so do not read them again. Reply to the user now.",
  ].join("\n\n");
}

function explain(decision: Exclude<Decision, { group: "answer" }> | undefined) {
  switch (decision?.group) {
    case "ask_user":
      return decision.question;
    case "leave_blank":
      return decision.reason;
    case "needs_other_section":
      return `Depends on another section: ${decision.needs}`;
    case undefined:
      return "This section could not be filled";
  }
}

const describeGroups = (groups: Map<string, string[]>) =>
  [...groups].map(([why, fields]) => `- ${why}\n  ${fields.join("\n  ")}`).join("\n") || "None";
