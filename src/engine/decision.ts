import { z } from "zod";
import { DEFAULT_LANG, LANGS, texts, type Lang } from "../i18n.js";
import { HANDOFF_REASONS, type BotDecision } from "./types.js";

/** Used on provider errors and on output that does not match the contract. */
export function fallbackDecision(lang: Lang = DEFAULT_LANG): BotDecision {
  return { reply: texts(lang).fallbackReply, faqIds: [], handoff: true, handoffReason: "no_answer", language: lang };
}

/** Used when the AI provider reports that its daily free allocation is exhausted: nobody needs to take over. */
export function quotaExceededDecision(lang: Lang = DEFAULT_LANG): BotDecision {
  return { reply: texts(lang).aiQuotaReply, faqIds: [], handoff: false, language: lang };
}

const rawDecisionSchema = z.object({
  reply: z.string().trim().min(1).max(1000),
  faq_ids: z.array(z.int()).max(10).default([]),
  handoff: z.boolean(),
  handoff_reason: z.enum(HANDOFF_REASONS).nullish(),
  // Only picks the language of the fixed handoff notice, so a bad value is ignored instead of rejecting the reply.
  language: z.enum(LANGS).nullish().catch(undefined),
});

/** Parses whatever the model returned (object or JSON text, possibly fenced). Returns null when unusable. */
export function parseDecision(raw: unknown, knownFaqIds: ReadonlySet<number>): BotDecision | null {
  const candidate = typeof raw === "string" ? parseJsonText(raw) : raw;
  const parsed = rawDecisionSchema.safeParse(candidate);
  if (!parsed.success) return null;

  const { reply, faq_ids, handoff, handoff_reason, language } = parsed.data;
  const decision: BotDecision = {
    reply,
    // Ids the model invented are dropped rather than trusted.
    faqIds: [...new Set(faq_ids)].filter((id) => knownFaqIds.has(id)),
    handoff,
  };
  if (language) decision.language = language;
  if (handoff) decision.handoffReason = handoff_reason ?? "no_answer";
  return decision;
}

function parseJsonText(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}
