import { createMiddleware, modelRetryMiddleware } from "langchain";

/** Long enough for the longest reply. A request that takes longer has probably hung. */
const TIMEOUT_MS = 5 * 60_000;

/**
 * Requests sometimes fail, or never get a reply. Give up on one after TIMEOUT_MS, and try a failed
 * one twice more. The retry comes first in the list, so that it also covers the timeout.
 */
export const retryModel = [
  modelRetryMiddleware({
    maxRetries: 2,
    // Not when the user stopped the run.
    retryOn: (error) => error.name !== "AbortError",
    // Fail instead of answering with the error as text.
    onFailure: "error",
  }),
  createMiddleware({
    name: "ModelTimeout",
    wrapModelCall: (request, handler) =>
      handler({ ...request, modelSettings: { ...request.modelSettings, timeout: TIMEOUT_MS } }),
  }),
];
