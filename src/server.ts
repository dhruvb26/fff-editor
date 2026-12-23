/**
 * The agent as a server. Send it a message, and it answers with what happens, one JSON object per line:
 *
 *   POST /  { "message": "...", "thread": "<id, to continue one>" }
 *
 *   { "type": "thread", "id": "..." }
 *   { "type": "tool", "name": "fill_form" }
 *   { "type": "section", "title": "...", "status": "running" | "done" | "failed" }
 *   { "type": "text", "text": "..." }
 *   { "type": "error", "message": "..." }
 *
 * Closing the connection stops the turn, and the next message to that thread first finishes it.
 */
import { randomUUID } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import { AIMessage, HumanMessage } from "langchain";
import { agent } from "./agent.js";
import { onThreadEvent } from "./events.js";
import { runInSession } from "./session.js";
import { createThreadId } from "./threads.js";
import { restoreUserMessages } from "./user-messages.js";
import { toLocalPath } from "./workspace.js";

const PORT = Number(process.env.PORT ?? 8787);
const OUTPUT_DIR = toLocalPath("/outputs");
/** Written when a turn ends. session.sh watches it, to copy a session's outputs out of its container. */
const TURN_ENDED = "/tmp/turn-ended";

/**
 * Lists the turn's trace next to the forms it saves, for evals/usage.ts. The first run to start is
 * the whole turn, and with tracing on its id is the trace's.
 */
function noteTrace() {
  let isNoted = false;
  return BaseCallbackHandler.fromMethods({
    async handleChainStart(_chain, _inputs, runId, parentRunId) {
      if (isNoted || parentRunId) return;
      isNoted = true;
      await mkdir(OUTPUT_DIR, { recursive: true });
      await appendFile(join(OUTPUT_DIR, "traces.txt"), `${runId}\n`);
    },
  });
}

async function runTurn(threadId: string, text: string, signal: AbortSignal, send: (event: object) => void) {
  const config = { configurable: { thread_id: threadId } };
  const streamTurn = async (input: { messages: HumanMessage[] } | null) => {
    const stream = await agent.stream(input, {
      ...config,
      callbacks: [noteTrace()],
      streamMode: "messages",
      // Save each step before the next one starts.
      durability: "sync",
      signal,
    });
    for await (const [chunk, metadata] of stream as AsyncIterable<[unknown, { lc_agent_name?: string }]>) {
      // Subagents stream here too. Their progress is reported by section instead.
      if (metadata?.lc_agent_name !== "main-agent" || !AIMessage.isInstance(chunk)) continue;
      const tools: { name?: string }[] = (chunk as { tool_call_chunks?: { name?: string }[] }).tool_call_chunks ?? [];
      for (const { name } of tools) if (name) send({ type: "tool", name });
      if (chunk.text) send({ type: "text", text: chunk.text });
    }
  };
  const stopListening = onThreadEvent(threadId, send);
  try {
    await runInSession(threadId, async () => {
      const { next, values } = await agent.graph.getState(config);
      restoreUserMessages(values.messages ?? []);
      // Finish the turn that was interrupted before starting a new one.
      if (next.length > 0) await streamTurn(null);
      await streamTurn({ messages: [new HumanMessage({ id: randomUUID(), content: text })] });
    });
  } finally {
    stopListening();
    await Bun.write(TURN_ENDED, String(Date.now()));
  }
}

Bun.serve({
  port: PORT,
  hostname: process.env.HOST ?? "127.0.0.1",
  // A turn can be quiet for a long time while subagents work.
  idleTimeout: 0,
  async fetch(request) {
    // A web page cannot send JSON here without the browser asking first, which this does not answer.
    if (request.method !== "POST" || !request.headers.get("Content-Type")?.includes("application/json")) {
      return new Response('POST / with JSON: { "message": "...", "thread": "..." }\n', { status: 400 });
    }
    const { message, thread } = (await request.json()) as { message: string; thread?: string };
    const threadId = thread || createThreadId(message);

    const encoder = new TextEncoder();
    const body = new ReadableStream({
      async start(controller) {
        const send = (event: object) => {
          // The client may have left already.
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          } catch {}
        };
        send({ type: "thread", id: threadId });
        try {
          await runTurn(threadId, message, request.signal, send);
        } catch (error) {
          if (!request.signal.aborted) {
            console.error(error);
            send({ type: "error", message: error instanceof Error ? error.message : String(error) });
          }
        }
        if (!request.signal.aborted) controller.close();
      },
    });
    return new Response(body, { headers: { "Content-Type": "application/x-ndjson" } });
  },
});

console.log(`The agent is at http://127.0.0.1:${PORT}`);
