import { createDeepAgent } from "deepagents";
import { backend } from "./backend.js";
import { formFillingTools } from "./form-filling/index.js";
import { convertImages } from "./middleware/convert-images.js";
import { labelUserMessages } from "./middleware/label-user-messages.js";
import { retryModel } from "./middleware/retry-model.js";
import { returnErrors } from "./middleware/return-errors.js";
import { model } from "./model.js";
import { extractPdfData, parsePdf } from "./read-pdf.js";
import { checkpointer } from "./threads.js";

const systemPrompt =
  "You help the user with their documents. Keep answers concise. The user's files are at / in the file tools, which is the folder shell commands start in. In shell commands, use relative paths, and never search outside that folder.";

export const agent = createDeepAgent({
  name: "main-agent",
  model,
  systemPrompt,
  backend,
  checkpointer,
  skills: ["/skills/"],
  tools: [parsePdf, extractPdfData, ...formFillingTools],
  middleware: [labelUserMessages, returnErrors, convertImages, ...retryModel],
});
