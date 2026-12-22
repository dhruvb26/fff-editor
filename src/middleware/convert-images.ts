import { createMiddleware, ToolMessage } from "langchain";

/**
 * read_file returns images in LangChain's format, which ChatOpenRouter sends unchanged, so the
 * model never sees them. Convert them to the format OpenRouter expects.
 */
export const convertImages = createMiddleware({
  name: "ConvertImages",
  wrapToolCall: async (request, handler) => {
    const result = await handler(request);
    if (ToolMessage.isInstance(result) && Array.isArray(result.content)) {
      result.content = result.content.map((block) =>
        block.type === "image" && "data" in block
          ? {
              type: "image_url",
              image_url: { url: `data:${block.mimeType};base64,${block.data}` },
            }
          : block,
      );
    }
    return result;
  },
});
