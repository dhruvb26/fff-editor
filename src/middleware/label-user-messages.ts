import { createMiddleware, HumanMessage } from "langchain";
import { getUserMessages } from "../user-messages.js";

/** Give each message from the user a short id that the agent can see and cite, such as "m1". */
export const labelUserMessages = createMiddleware({
  name: "LabelUserMessages",
  beforeAgent: ({ messages }) => {
    const message = messages.at(-1);
    if (!HumanMessage.isInstance(message)) return;
    const userMessages = getUserMessages();
    const id = `m${userMessages.size + 1}`;
    userMessages.set(id, message.text);
    return { messages: [new HumanMessage({ id: message.id, content: `[${id}] ${message.text}` })] };
  },
});
