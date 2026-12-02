import type { HandoffReason } from "../engine/types.js";

export type Channel = "web" | "whatsapp";
export type ConversationStatus = "bot" | "human";
export type MessageRole = "user" | "bot" | "agent";

export interface Faq {
  id: number;
  question: string;
  /** Optional English version of the question, shown when the UI is in English. */
  questionEn: string | null;
  answer: string;
  tags: string;
  updatedAt: string;
}

export interface FaqInput {
  question: string;
  questionEn: string | null;
  answer: string;
  tags: string;
}

/** Both versions of a FAQ question. */
export type FaqQuestions = Pick<Faq, "question" | "questionEn">;

export interface Conversation {
  id: number;
  channel: Channel;
  externalId: string;
  /** Raw WhatsApp number, only for the whatsapp channel. Never exposed through the API. */
  replyTo: string | null;
  status: ConversationStatus;
  handoffReason: HandoffReason | null;
  userMessageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationSummary extends Conversation {
  lastText: string | null;
  lastRole: MessageRole | null;
}

export interface Message {
  id: number;
  conversationId: number;
  role: MessageRole;
  text: string;
  faqIds: number[];
  handoffReason: HandoffReason | null;
  createdAt: string;
}

export interface NewMessage {
  conversationId: number;
  role: MessageRole;
  text: string;
  faqIds?: number[];
  handoffReason?: HandoffReason;
}
