import { ChatOpenRouter } from "@langchain/openrouter";
import { Redacted } from "effect";
import { openRouterConfig, readConfig } from "./env.js";

const { apiKey, model: name } = readConfig(openRouterConfig);

export const model = new ChatOpenRouter({ model: name, apiKey: Redacted.value(apiKey) });
