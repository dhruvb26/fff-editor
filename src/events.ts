/** What happens during a run, for whoever shows its progress. */
import { getThreadId } from "./session.js";

export type SectionStatus = "running" | "done" | "failed";

export type ThreadEvent = { type: "section"; title: string; status: SectionStatus; error?: string };

type Listener = (event: ThreadEvent) => void;

const listeners = new Map<string, Set<Listener>>();

/** Returns a function that stops listening. */
export function onThreadEvent(threadId: string, listener: Listener) {
  let set = listeners.get(threadId);
  if (!set) listeners.set(threadId, (set = new Set()));
  set.add(listener);
  return () => void set.delete(listener);
}

export function emitThreadEvent(event: ThreadEvent) {
  for (const listener of listeners.get(getThreadId()) ?? []) listener(event);
}
