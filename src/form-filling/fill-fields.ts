import { tool } from "langchain";
import { findProblem } from "./check-answers.js";
import { countAnswers, type Decision, editForm, getForm } from "./form.js";
import { filledFields, listFieldIds } from "./schema.js";

/** Subagents use this for their section, and the main agent for changes. */
export const fillFields = tool(
  async (filled) => {
    const form = await getForm(filled.form_id);
    const unknown = listFieldIds(filled).filter((id) => !form.fields.has(id));
    if (unknown.length > 0) throw new Error(`There is no field ${unknown.join(", ")}`);

    const answers = filled.answers.map((answer) => {
      // Some forms have options that start with a space, which the model leaves out.
      const options = form.fields.get(answer.field)!.options;
      return { ...answer, value: options?.find((option) => option.trim() === answer.value) ?? answer.value };
    });

    // An answer with a problem is not saved. The rest of the call is.
    const changes = new Map<string, Decision>();
    const notSaved: string[] = [];
    for (const answer of answers) {
      const { field, value, reason, source } = answer;
      const problem = findProblem(form, answer, answers);
      if (problem) notSaved.push(`${field} was not saved: ${problem}`);
      else changes.set(field, { group: "answer", value, reason, source });
    }
    for (const { fields, reason } of filled.leave_blank) {
      for (const id of fields) changes.set(id, { group: "leave_blank", reason });
    }
    for (const { fields, question } of filled.ask_user) {
      for (const id of fields) changes.set(id, { group: "ask_user", question });
    }
    for (const { fields, needs } of filled.needs_other_section) {
      for (const id of fields) changes.set(id, { group: "needs_other_section", needs });
    }
    await editForm(form, changes);

    return [
      `Saved ${form.outputPath}, with ${countAnswers(form)} of ${form.fields.size} fields filled.`,
      ...notSaved,
    ].join("\n");
  },
  {
    name: "fill_fields",
    description: "Fill or change fields of a form that fill_form started, and save the PDF.",
    schema: filledFields,
  },
);
