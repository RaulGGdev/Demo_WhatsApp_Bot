import type { Conversation, ConversationSummary, Faq, Message } from "./types.js";

// Row shapes as stored in D1 (snake_case) and the mappers to the domain types.

export interface FaqRow {
  id: number;
  question: string;
  question_en: string | null;
  answer: string;
  tags: string;
  updated_at: string;
}

export interface ConversationRow {
  id: number;
  channel: Conversation["channel"];
  external_id: string;
  reply_to: string | null;
  status: Conversation["status"];
  handoff_reason: Conversation["handoffReason"];
  user_message_count: number;
  created_at: string;
  updated_at: string;
}

export interface ConversationSummaryRow extends ConversationRow {
  last_text: string | null;
  last_role: ConversationSummary["lastRole"];
}

export interface MessageRow {
  id: number;
  conversation_id: number;
  role: Message["role"];
  text: string;
  faq_ids_json: string;
  handoff_reason: Message["handoffReason"];
  created_at: string;
}

export const toFaq = (r: FaqRow): Faq => ({
  id: r.id,
  question: r.question,
  questionEn: r.question_en,
  answer: r.answer,
  tags: r.tags,
  updatedAt: r.updated_at,
});

export const toConversation = (r: ConversationRow): Conversation => ({
  id: r.id,
  channel: r.channel,
  externalId: r.external_id,
  replyTo: r.reply_to,
  status: r.status,
  handoffReason: r.handoff_reason,
  userMessageCount: r.user_message_count,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const toConversationSummary = (r: ConversationSummaryRow): ConversationSummary => ({
  ...toConversation(r),
  lastText: r.last_text,
  lastRole: r.last_role,
});

export const toMessage = (r: MessageRow): Message => ({
  id: r.id,
  conversationId: r.conversation_id,
  role: r.role,
  text: r.text,
  faqIds: parseIds(r.faq_ids_json),
  handoffReason: r.handoff_reason,
  createdAt: r.created_at,
});

function parseIds(json: string): number[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((v): v is number => Number.isInteger(v)) : [];
  } catch {
    return [];
  }
}
