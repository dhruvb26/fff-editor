import { Config, ConfigProvider, Effect, Schema } from "effect";

const secret = Schema.Redacted(Schema.NonEmptyString);

export const openRouterConfig = Config.all({
  apiKey: Config.schema(secret, "OPENROUTER_API_KEY"),
  model: Config.NonEmptyString("OPENROUTER_MODEL"),
});

export const reductoConfig = Config.all({
  apiKey: Config.schema(secret, "REDUCTO_API_KEY"),
});

export function readConfig<A>(config: Config.Config<A>): A {
  return Effect.runSync(config.parse(ConfigProvider.fromEnvRecord(process.env)));
}
