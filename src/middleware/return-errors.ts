import { createMiddleware, ToolMessage } from "langchain";

/** Tell the model when a tool fails, so it can fix the problem. Otherwise the whole run would stop. */
export const returnErrors = createMiddleware({
  name: "ReturnErrors",
  wrapToolCall: async (request, handler) => {
    try {
      return await handler(request);
    } catch (error) {
      // The user stopped the run. The call must stay unfinished, so that it runs again on resume.
      if (request.runtime.signal?.aborted) throw error;
      return new ToolMessage({
        content: `Error: ${error instanceof Error ? error.message : String(error)}`,
        tool_call_id: request.toolCall.id ?? "",
        name: request.toolCall.name,
        status: "error",
      });
    }
  },
});
