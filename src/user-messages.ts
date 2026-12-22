import { type BaseMessage, HumanMessage } from "langchain";
import { getThreadId } from "./session.js";

const messagesByThread = new Map<string, Map<string, string>>();

/** What the user said in the current thread, by message id. */
export function getUserMessages() {
  const threadId = getThreadId();
  let messages = messagesByThread.get(threadId);
  if (!messages) messagesByThread.set(threadId, (messages = new Map()));
  return messages;
}

const LABEL = /^\[(m\d+)\] ([\s\S]*)$/;

/** Fill the user messages from a resumed thread, where LabelUserMessages put each id in the text. */
export function restoreUserMessages(messages: BaseMessage[]) {
  const userMessages = getUserMessages();
  for (const message of messages) {
    if (!HumanMessage.isInstance(message)) continue;
    const [, id, text] = message.text.match(LABEL) ?? [];
    if (id && text) userMessages.set(id, text);
  }
}
