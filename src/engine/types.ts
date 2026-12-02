import type { Lang } from "../i18n.js";

export const HANDOFF_REASONS = ["no_answer", "complaint", "reservation", "user_request", "sensitive"] as const;
export type HandoffReason = (typeof HANDOFF_REASONS)[number];

export interface FaqEntry {
  id: number;
  question: string;
  answer: string;
}

export interface HistoryTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AnswerInput {
  faqs: readonly FaqEntry[];
  /** Most recent turns, oldest first, excluding the message being answered. */
  history: readonly HistoryTurn[];
  userText: string;
  /** UI language of the channel when it is known (web chat). Only used for fixed fallback texts. */
  lang?: Lang;
}

export interface BotDecision {
  reply: string;
  faqIds: number[];
  handoff: boolean;
  handoffReason?: HandoffReason;
  /** Language the model wrote the reply in, when it said so. */
  language?: Lang;
}

/** The provider boundary: swap Workers AI for any other LLM (or a fake in tests) by implementing this. */
export interface AnswerEngine {
  /** Never throws: provider failures resolve to a safe handoff decision. */
  answer(input: AnswerInput): Promise<BotDecision>;
}
