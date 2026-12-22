import {
  AIMessage,
  createAgent,
  createMiddleware,
  HumanMessage,
  modelCallLimitMiddleware,
  type StructuredTool,
  ToolMessage,
} from "langchain";
import { retryModel } from "./middleware/retry-model.js";
import { returnErrors } from "./middleware/return-errors.js";
import { model } from "./model.js";

type SubagentTask = {
  instructions: string;
  tools: StructuredTool[];
  /** What is left to do, which the subagent is told after each call. It stops once this is undefined. */
  whatIsLeft: () => string | undefined;
  /** Throws if a tool call is not allowed, which the subagent then sees as an error. */
  checkCall: (args: unknown) => void;
  signal?: AbortSignal;
};

/** Some models, such as Claude Sonnet 5.5, reject a request that forces a tool call. */
let canForceTools = true;
const isForcedToolError = (error: unknown) =>
  /tool_choice|forced tool use/i.test(error instanceof Error ? error.message : String(error));

/** Run a subagent that works only through its tools. It can give up, so check the result. */
export async function runSubagent({ instructions, tools, whatIsLeft, checkCall, signal }: SubagentTask) {
  const agent = createAgent({
    name: "subagent",
    model,
    systemPrompt: instructions,
    tools,
    middleware: [
      // First, so that it also returns the errors from checkCall.
      returnErrors,
      ...retryModel,
      createMiddleware({
        name: "TaskRules",
        beforeModel: {
          canJumpTo: ["end"],
          hook: () => (whatIsLeft() ? undefined : { jumpTo: "end" as const }),
        },
        wrapModelCall: async (request, handler) => {
          if (canForceTools) {
            try {
              return await handler({ ...request, toolChoice: "required" });
            } catch (error) {
              if (!isForcedToolError(error)) throw error;
              canForceTools = false;
            }
          }
          return handler(request);
        },
        // A model that was not forced to call a tool can answer in text instead, so send it back.
        afterModel: {
          canJumpTo: ["model"],
          hook: ({ messages }) => {
            const last = messages.at(-1);
            const left = whatIsLeft();
            if (!left || !AIMessage.isInstance(last) || (last.tool_calls ?? []).length > 0) return;
            return {
              messages: [new HumanMessage(`You can only work through your tools. ${left}`)],
              jumpTo: "model" as const,
            };
          },
        },
        wrapToolCall: async (request, handler) => {
          checkCall(request.toolCall.args);
          const result = await handler(request);
          const left = whatIsLeft();
          if (left && ToolMessage.isInstance(result)) result.content = `${result.text}\n${left}`;
          return result;
        },
      }),
      modelCallLimitMiddleware({ runLimit: 10, exitBehavior: "end" }),
    ],
    checkpointer: false,
  });
  await agent.invoke({ messages: [new HumanMessage("Start your task.")] }, { signal });
}
