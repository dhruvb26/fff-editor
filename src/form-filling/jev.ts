import { TypeSafeClassifier } from "@langchain/typesafe";
import { Redacted } from "effect";
import { openRouterConfig, readConfig } from "../env.js";

/** Jev answers questions about its input with probabilities, not text. Called through OpenRouter. */
export const jev = new TypeSafeClassifier({
  model: "typesafe/jev-1.16",
  baseUrl: "https://openrouter.ai/api",
  apiKey: Redacted.value(readConfig(openRouterConfig).apiKey),
  maxConcurrency: 16,
  maxRetries: 3,
});
