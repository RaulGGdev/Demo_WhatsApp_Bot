import { logError } from "../log.js";
import { DEFAULT_LANG } from "../i18n.js";
import { fallbackDecision, parseDecision, quotaExceededDecision } from "./decision.js";
import { buildMessages, RESPONSE_JSON_SCHEMA } from "./prompt.js";
import type { AnswerEngine, AnswerInput, BotDecision } from "./types.js";

/** Minimal surface of the Workers AI binding that this engine needs. */
export interface AiRunner {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

export class WorkersAiEngine implements AnswerEngine {
  constructor(
    private readonly ai: AiRunner,
    private readonly model: string,
  ) {}

  async answer(input: AnswerInput): Promise<BotDecision> {
    try {
      const output = await this.ai.run(this.model, {
        messages: buildMessages(input),
        response_format: { type: "json_schema", json_schema: RESPONSE_JSON_SCHEMA },
        max_tokens: 400,
        temperature: 0.1,
      });
      const knownIds = new Set(input.faqs.map((f) => f.id));
      const decision = parseDecision(extractPayload(output), knownIds);
      if (decision) return decision;
      console.error(JSON.stringify({ level: "error", event: "invalid_model_output" }));
      return fallbackDecision(input.lang);
    } catch (err) {
      if (isQuotaError(err)) {
        logError("workers_ai_quota_exceeded", err);
        return quotaExceededDecision(input.lang ?? DEFAULT_LANG);
      }
      logError("workers_ai_failed", err);
      return fallbackDecision(input.lang);
    }
  }
}

/** Workers AI signals an exhausted daily free allocation with error code 4006. */
function isQuotaError(err: unknown): boolean {
  return err instanceof Error && /4006|daily free allocation|neurons/i.test(err.message);
}

/** Workers AI returns `{ response }`, where `response` is an object in JSON mode and text otherwise. */
function extractPayload(output: unknown): unknown {
  if (typeof output === "object" && output !== null && "response" in output) {
    return (output as { response: unknown }).response;
  }
  return output;
}
