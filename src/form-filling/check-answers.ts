import { getUserMessages } from "../user-messages.js";
import { toAgentPath } from "../workspace.js";
import type { Form } from "./form.js";
import type { Answer } from "./schema.js";

/** Shorter quotes, such as a single digit, would match almost any document. */
const MIN_QUOTE_LENGTH = 5;

/**
 * What is wrong with an answer, if anything: its value does not fit the field, or its source is not
 * real. `answers` are all the answers given in the same call, which a source may refer to.
 */
export function findProblem(form: Form, { field, value, source }: Answer, answers: Answer[]) {
  const { options, custom_value_allowed, max_length } = form.fields.get(field)!;
  if (options && !custom_value_allowed && !options.includes(value)) {
    return `"${value}" is not one of ${JSON.stringify(options)}`;
  }
  if (max_length && value.length > max_length) {
    return `"${value}" is longer than ${max_length} characters`;
  }

  if (source.type === "field") {
    const isFilled = (id: string) =>
      answers.some((answer) => answer.field === id) || form.decisions.get(id)?.group === "answer";
    const missing = source.fields.filter((id) => id === field || !isFilled(id));
    return missing.length > 0 ? `${missing.join(", ")} is not another filled field` : undefined;
  }

  const from = source.type === "document" ? source.path : source.message;
  const text =
    source.type === "document"
      ? form.sources.get(toAgentPath(source.path))
      : getUserMessages().get(source.message);
  if (text === undefined) return `"${from}" is not one of the sources`;

  // A quote can join parts that are apart in the source with "...".
  const parts = source.quote.split(/\.{3}|…/).map(simplify);
  if (source.type === "document" && parts.join("").length < MIN_QUOTE_LENGTH) {
    return "the quote is too short. Include the words around the answer";
  }
  if (!parts.every((part) => simplify(text).includes(part))) {
    return `these words are not in ${from}: "${source.quote}"`;
  }
}

/** Keep only letters and digits, because OCR text has its own markup and spacing. */
const simplify = (text: string) =>
  text
    .replace(/<[^>]+>/g, " ")
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .toLowerCase();
