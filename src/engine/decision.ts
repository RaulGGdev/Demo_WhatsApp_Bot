import { z } from "zod";
import { HANDOFF_REASONS, type BotDecision } from "./types.js";

export const FALLBACK_REPLY = "Ahora mismo no puedo responderte con seguridad.";

/** Appended to every reply that hands the conversation to a person, so the wording never depends on the model. */
export const HANDOFF_NOTICE = "Te paso con una persona del equipo: te contestará por aquí en cuanto pueda.";

/** Used on provider errors and on output that does not match the contract. */
export function fallbackDecision(): BotDecision {
  return { reply: FALLBACK_REPLY, faqIds: [], handoff: true, handoffReason: "no_answer" };
}

const rawDecisionSchema = z.object({
  reply: z.string().trim().min(1).max(1000),
  faq_ids: z.array(z.int()).max(10).default([]),
  handoff: z.boolean(),
  handoff_reason: z.enum(HANDOFF_REASONS).nullish(),
});

/** Parses whatever the model returned (object or JSON text, possibly fenced). Returns null when unusable. */
export function parseDecision(raw: unknown, knownFaqIds: ReadonlySet<number>): BotDecision | null {
  const candidate = typeof raw === "string" ? parseJsonText(raw) : raw;
  const parsed = rawDecisionSchema.safeParse(candidate);
  if (!parsed.success) return null;

  const { reply, faq_ids, handoff, handoff_reason } = parsed.data;
  const decision: BotDecision = {
    reply,
    // Ids the model invented are dropped rather than trusted.
    faqIds: [...new Set(faq_ids)].filter((id) => knownFaqIds.has(id)),
    handoff,
  };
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
