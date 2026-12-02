import type { Repo } from "./repo/index.js";
import type { AnswerEngine } from "./engine/types.js";

export const MAX_TEXT_LENGTH = 500;
export const MAX_USER_MESSAGES_PER_WEB_CONVERSATION = 40;
export const HISTORY_TURNS = 6;
export const MAX_FAQS = 100;

type SecretName =
  | "ADMIN_TOKEN"
  | "WHATSAPP_VERIFY_TOKEN"
  | "WHATSAPP_APP_SECRET"
  | "WHATSAPP_ACCESS_TOKEN"
  | "WHATSAPP_PHONE_NUMBER_ID";

/** Bindings and vars come from the generated `Env`; every secret is optional (feature is disabled without it). */
export type AppEnv = Pick<Env, "DB" | "AI" | "RATE_LIMITER" | "AI_MODEL" | "GRAPH_API_VERSION"> &
  Partial<Record<SecretName, string>>;

/** Everything a request handler needs that can be swapped in tests. */
export interface Services {
  repo: Repo;
  engine: AnswerEngine;
  fetchFn: typeof fetch;
}

export type AppContext = {
  Bindings: AppEnv;
  Variables: { services: Services };
};
