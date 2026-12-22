import { z } from "zod";

const fields = z.array(z.string()).min(1).describe("Field ids, e.g. f12");
const text = z.string().trim().min(1);
const quote = text.describe("The exact words that give this answer. Join separate parts with ' ... '");

const source = z
  .discriminatedUnion("type", [
    z.object({
      type: z.literal("document"),
      path: z.string().describe("Path of the source file"),
      quote,
    }),
    z.object({
      type: z.literal("field"),
      fields: fields.describe("The other filled fields it comes from"),
    }),
    z.object({
      type: z.literal("user"),
      message: z.string().describe("Message id, e.g. m1"),
      quote,
    }),
  ])
  .describe("A source file, other fields of this form, or something the user said");
export type Source = z.infer<typeof source>;

const answer = z.object({
  field: z.string().describe("Field id, e.g. f12"),
  value: text.describe("Text, or one of the field's options copied exactly"),
  source,
  reason: text.describe("How the source answers this field, including the page and any reformatting. If another source disagrees, say what it says and why you trust this one more"),
});
export type Answer = z.infer<typeof answer>;

export const filledFields = z.object({
  form_id: z.string().describe("The id from fill_form"),
  answers: z.array(answer).default([]),
  leave_blank: z
    .array(
      z.object({
        fields,
        reason: text.describe("Why they are blank, such as the instruction that says to skip them"),
      }),
    )
    .default([]),
  ask_user: z
    .array(
      z.object({ fields, question: text.describe("What to ask, including what each source says") }),
    )
    .default([]),
  needs_other_section: z
    .array(
      z.object({
        fields,
        needs: text.describe(
          "Which answer they need from which part, and any instruction for using it",
        ),
      }),
    )
    .default([]),
});
type FilledFields = z.infer<typeof filledFields>;

export const listFieldIds = (filled: FilledFields) => [
  ...filled.answers.map(({ field }) => field),
  ...[...filled.leave_blank, ...filled.ask_user, ...filled.needs_other_section].flatMap(
    ({ fields }) => fields,
  ),
];
