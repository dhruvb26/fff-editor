/** Splits a form into sections of related fields. Reducto finds the headings, and Jev judges them. */
import { jev } from "./jev.js";
import type { Field } from "./pdf-fields.js";
import type { Block } from "../read-pdf.js";

/** Longer sections are split at a sub-heading, leaving at least MIN_FIELDS if possible. */
const MAX_FIELDS = 40;
const MIN_FIELDS = 20;

export type Section = {
  title: string;
  text: string;
  fieldIds: string[];
};

type Part = {
  title: string;
  page: number;
  text: string[];
  fieldIds: string[];
  /** Whether it starts a main section of the form, or repeats that section's heading. */
  level: "main" | "sub" | "continued";
  /** How likely it is, from 0 to 1, that it starts a new topic. */
  newTopic: number;
};

export async function splitIntoSections(
  blocks: Block[],
  fields: Map<string, Field>,
): Promise<Section[]> {
  const parts: Part[] = [];
  const headings: Part[] = [];
  const partOf = new Map<Block, Part>();
  for (const block of blocks) {
    if (block.type === "Footer" || block.type === "Page Number") continue;
    const isHeading = block.type === "Section Header" || block.type === "Title";
    const text = block.content.replace(/<[^>]+>/g, "").trim();
    let part = parts.at(-1);
    if (!part || isHeading || part.page !== block.bbox.page) {
      const title = isHeading ? text.replaceAll("\n", " ") : (part?.title ?? "Start of form");
      part = { title, page: block.bbox.page, text: [], fieldIds: [], level: "sub", newTopic: 0 };
      parts.push(part);
      if (isHeading) headings.push(part);
    }
    part.text.push(text);
    partOf.set(block, part);
  }
  for (const [id, field] of fields) {
    const block = findBlock(field, [...partOf.keys()]);
    const part = block ? partOf.get(block)! : parts[0]!;
    part.fieldIds.push(id);
  }

  await judgeHeadings(headings);
  const groups: Part[][] = [];
  for (const part of parts) {
    if (part.level === "main" || groups.length === 0) groups.push([]);
    const group = groups.at(-1)!;
    group.push(part);
    if (part.level === "continued") part.title = group[0]!.title;
  }
  return groups.flatMap(splitGroup);
}

async function judgeHeadings(headings: Part[]) {
  if (headings.length === 0) return;
  const { choices, nouls } = await jev.invoke({
    state: {
      headings: headings.map(({ title, page }, index) => `${index + 1}. (page ${page}) ${title}`),
    },
    questions: Object.fromEntries(
      headings.flatMap(({ title }, index) => [
        [
          `level_${index}`,
          {
            type: "choice" as const,
            instructions: `These are all the headings of a form, in order. What is heading ${index + 1}, "${title}"?`,
            criteria: {
              main: "It starts a new main section, at the highest level the form is divided into",
              sub: "It is a smaller heading or a question inside a main section",
              continued: "It repeats the main section that is already open, for example on a new page",
            },
          },
        ],
        [
          `topic_${index}`,
          {
            type: "noul" as const,
            instructions: `Does heading ${index + 1}, "${title}", start a different topic from the heading before it? For example, it is about another person or thing, and does not continue the same list.`,
          },
        ],
      ]),
    ),
  });
  headings.forEach((part, index) => {
    part.level = choices[`level_${index}`]!.choice as Part["level"];
    part.newTopic = nouls[`topic_${index}`]!.noul;
  });
}

function splitGroup(group: Part[]): Section[] {
  const main = group[0]!;
  const sections: Section[] = [];
  let rest = group;
  while (rest.length > 0) {
    const batch = rest.slice(0, findSplit(rest));
    rest = rest.slice(batch.length);
    const fieldIds = batch.flatMap((part) => part.fieldIds);
    if (fieldIds.length === 0) continue;
    const topic = batch[0]!.title;
    sections.push({
      title: topic === main.title ? main.title : `${main.title}: ${topic}`,
      // The main heading's part has the instructions, so every section needs it.
      text: [...new Set([main, ...batch])].flatMap(({ text }) => text).join("\n"),
      fieldIds,
    });
  }
  return sections;
}

/** How many parts to take next: up to the clearest change of topic that gives a good size. */
function findSplit(parts: Part[]) {
  const total = parts.reduce((sum, { fieldIds }) => sum + fieldIds.length, 0);
  if (total <= MAX_FIELDS) return parts.length;
  let best = 1;
  let count = parts[0]!.fieldIds.length;
  for (let index = 1; index < parts.length && count <= MAX_FIELDS; index++) {
    const isTooSmall = parts
      .slice(0, best)
      .reduce((sum, { fieldIds }) => sum + fieldIds.length, 0) < MIN_FIELDS;
    if (isTooSmall || parts[index]!.newTopic >= parts[best]!.newTopic) best = index;
    count += parts[index]!.fieldIds.length;
  }
  return best;
}

/** The block a field is in, or else the nearest one. Smaller blocks win, because they are more specific. */
function findBlock({ page, position }: Field, blocks: Block[]) {
  const x = position.left + position.width / 2;
  const y = position.top + position.height / 2;
  const score = ({ bbox }: Block) => {
    const dx = Math.max(bbox.left - x, 0, x - bbox.left - bbox.width);
    const dy = Math.max(bbox.top - y, 0, y - bbox.top - bbox.height);
    return Math.hypot(dx, dy) + (bbox.width * bbox.height) / 1000;
  };
  return blocks
    .filter(({ bbox }) => bbox.page === page)
    .reduce<Block | undefined>(
      (best, block) => (best && score(best) <= score(block) ? best : block),
      undefined,
    );
}
