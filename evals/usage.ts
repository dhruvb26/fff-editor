/**
 * What the agent's turns cost and how long they took, read from their LangSmith traces:
 *
 *   bun evals/usage.ts [output folder]
 *
 * The server lists every turn's trace in traces.txt, next to the PDFs it saved. This writes
 * usage.json beside them, which score.ts puts in the report. It needs LANGSMITH_READ, a LangSmith
 * key that may read runs. The key for tracing may not.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findOutputFolders } from "./score.js";

const API_URL = process.env.LANGSMITH_ENDPOINT ?? "https://api.smith.langchain.com";
const KEY = process.env.LANGSMITH_READ;

export type Usage = {
  traces: number;
  /** Added up over the traces. Turns that ran at the same time took less time than this together. */
  seconds: number;
  longestSeconds: number;
  inputTokens: number;
  outputTokens: number;
  /** In dollars, at list prices, so before any discount for cached input. */
  cost: number;
  models: Record<string, { inputTokens: number; outputTokens: number; cost: number }>;
};

type Run = {
  start_time: string;
  end_time?: string;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_cost?: number;
  extra?: { metadata?: { ls_model_name?: string } };
};

/** LangSmith allows only a few requests a second, so wait and try again when it says so. */
async function query(body: object): Promise<{ runs: Run[]; cursors?: { next?: string } }> {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`${API_URL}/api/v1/runs/query`, {
      method: "POST",
      headers: { "x-api-key": KEY!, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.ok) return (await response.json()) as { runs: Run[]; cursors?: { next?: string } };
    if (response.status !== 429 || attempt === 8) throw new Error(`LangSmith: ${response.status} ${await response.text()}`);
    await Bun.sleep(3000 * attempt);
  }
}

async function queryAll(body: object) {
  const runs: Run[] = [];
  for (let cursor: string | undefined; ; ) {
    const page = await query({ ...body, limit: 100, ...(cursor && { cursor }) });
    runs.push(...page.runs);
    cursor = page.cursors?.next;
    if (!cursor) return runs;
    await Bun.sleep(500);
  }
}

/** Dollars per token, for the models OpenRouter lists. */
async function readPrices() {
  const response = await fetch("https://openrouter.ai/api/v1/models");
  const { data } = (await response.json()) as { data: { id: string; pricing: { prompt: string; completion: string } }[] };
  return new Map(data.map(({ id, pricing }) => [id, { input: Number(pricing.prompt), output: Number(pricing.completion) }]));
}

const seconds = ({ start_time, end_time }: Run) =>
  end_time ? (Date.parse(`${end_time}Z`) - Date.parse(`${start_time}Z`)) / 1000 : 0;

async function readUsage(traceIds: string[], prices: Awaited<ReturnType<typeof readPrices>>): Promise<Usage> {
  const usage: Usage = { traces: traceIds.length, seconds: 0, longestSeconds: 0, inputTokens: 0, outputTokens: 0, cost: 0, models: {} };
  for (const trace of traceIds) {
    const root = (await query({ id: [trace], select: ["start_time", "end_time"] })).runs[0]!;
    usage.seconds += seconds(root);
    usage.longestSeconds = Math.max(usage.longestSeconds, seconds(root));
    // Every model call of the turn: the main agent's, the subagents', and Jev's.
    const calls = await queryAll({ trace, run_type: "llm", select: ["extra", "prompt_tokens", "completion_tokens", "total_cost"] });
    for (const call of calls) {
      const model = call.extra?.metadata?.ls_model_name ?? "unknown";
      const input = call.prompt_tokens ?? 0;
      const output = call.completion_tokens ?? 0;
      const price = prices.get(model);
      // LangSmith does not know every model's price, so use its own figure only where OpenRouter has none.
      const cost = price && price.input > 0 ? input * price.input + output * price.output : (call.total_cost ?? 0);
      const total = (usage.models[model] ??= { inputTokens: 0, outputTokens: 0, cost: 0 });
      total.inputTokens += input;
      total.outputTokens += output;
      total.cost += cost;
      usage.inputTokens += input;
      usage.outputTokens += output;
      usage.cost += cost;
    }
    await Bun.sleep(500);
  }
  return usage;
}

const outputDir = process.argv[2] ?? join(import.meta.dirname, "..", "workspace", "outputs");
const prices = await readPrices();
for (const folder of findOutputFolders(outputDir)) {
  const file = join(folder, "traces.txt");
  if (!existsSync(file)) {
    console.log(`${folder}: no traces.txt, skipped`);
    continue;
  }
  const traceIds = [...new Set(readFileSync(file, "utf8").split("\n").map((line) => line.trim()).filter(Boolean))];
  const usage = await readUsage(traceIds, prices);
  writeFileSync(join(folder, "usage.json"), JSON.stringify(usage, null, 2));
  console.log(`${folder}: ${usage.traces} traces, $${usage.cost.toFixed(2)}, ${Math.round(usage.seconds)}s`);
}
