import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { Redacted } from "effect";
import { tool } from "langchain";
import Reducto, { toFile } from "reductoai";
import { z } from "zod";
import { readConfig, reductoConfig } from "./env.js";
import { toLocalPath } from "./workspace.js";

const reducto = new Reducto({
  apiKey: Redacted.value(readConfig(reductoConfig).apiKey),
  timeout: 3 * 60_000,
});

/** A heading, paragraph, or table, and where it is. Positions are fractions of the page. */
export type Block = {
  type: string;
  content: string;
  bbox: { page: number; left: number; top: number; width: number; height: number };
};
type Chunk = { content: string; blocks: Block[] };
type ParsedPdf = { jobId: string; text: string; blocks: Block[] };

/** By the file's contents, so that a file is read once however many forms use it. */
const cache = new Map<string, Promise<ParsedPdf>>();

export async function readPdf(path: string) {
  const content = await readFile(toLocalPath(path));
  const hash = createHash("sha256").update(content).digest("hex");
  let result = cache.get(hash);
  if (!result) {
    result = parse(content, basename(path));
    cache.set(hash, result);
    result.catch(() => cache.delete(hash));
  }
  return result;
}

async function parse(content: Uint8Array, name: string): Promise<ParsedPdf> {
  const { file_id } = await reducto.upload({ file: await toFile(content, name) });
  const response = await reducto.parse.run({
    input: file_id,
    settings: { model: "r-1" },
    formatting: { add_page_markers: true },
  });
  if (!("result" in response)) throw new Error("Reducto did not return any text");

  // Long documents come back as a link to the text.
  const chunks =
    response.result.type === "url"
      ? await downloadChunks(response.result.url)
      : (response.result.chunks as Chunk[]);

  return {
    jobId: response.job_id,
    text: chunks.map(({ content }) => content).join("\n\n"),
    blocks: chunks.flatMap(({ blocks }) => blocks),
  };
}

async function downloadChunks(url: string): Promise<Chunk[]> {
  const response = await fetch(url);
  const result = (await response.json()) as Chunk[] | { chunks: Chunk[] };
  return Array.isArray(result) ? result : result.chunks;
}

export const parsePdf = tool(
  async ({ path }) => {
    const { jobId, text } = await readPdf(path);
    return `job_id: ${jobId}\n\n${text}`;
  },
  {
    name: "parse_pdf",
    description: "Read a PDF with OCR. Returns its text and a job_id.",
    schema: z.object({ path: z.string() }),
  },
);

export const extractPdfData = tool(
  async ({ job_id, schema }) => {
    const response = await reducto.extract.run({
      input: `jobid://${job_id}`,
      instructions: {
        schema,
        system_prompt:
          "Only return values that appear in the document. Use null for anything missing.",
      },
    });
    if (!("result" in response)) throw new Error("Reducto did not return any data");
    return JSON.stringify(response.result, null, 2);
  },
  {
    name: "extract_pdf_data",
    description: "Extract structured JSON from a parsed PDF.",
    schema: z.object({
      job_id: z.string(),
      schema: z
        .looseObject({ type: z.literal("object"), properties: z.record(z.string(), z.unknown()) })
        .describe("JSON Schema for the data"),
    }),
  },
);
