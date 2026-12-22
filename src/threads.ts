import { randomUUID } from "node:crypto";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { PostgresStore } from "@langchain/langgraph-checkpoint-postgres/store";

const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgres://postgres:postgres@127.0.0.1:5432/pdf_editor";

/** Every thread's messages. */
export const checkpointer = PostgresSaver.fromConnString(DATABASE_URL);

/** What belongs to a thread besides its messages: its forms. */
export const store = PostgresStore.fromConnString(DATABASE_URL);

/** Servers that start together on a new database all try to create its tables, and all but one fail. */
async function setUp(tables: { setup(): Promise<unknown> }) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await tables.setup();
    } catch (error) {
      if (attempt === 5) throw error;
      await Bun.sleep(500 * attempt);
    }
  }
}

await setUp(checkpointer);
await setUp(store);

/** An id that shows what the thread is about, such as "fill-in-forms-g-1145-pdf-3f2a9c". */
export function createThreadId(firstMessage: string) {
  const words = firstMessage.toLowerCase().match(/[a-z0-9]+/g) ?? ["thread"];
  return [...words.slice(0, 6), randomUUID().slice(0, 6)].join("-");
}
