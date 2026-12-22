import { AsyncLocalStorage } from "node:async_hooks";

/** The server runs several threads at once, so each run carries its own thread id. */
const sessions = new AsyncLocalStorage<string>();

/** Run code, and everything it starts, as part of a thread. */
export const runInSession = <T>(threadId: string, run: () => T) => sessions.run(threadId, run);

export const getThreadId = () => sessions.getStore()!;
