import type { Message, Repo } from "../repo/index.js";

export interface MessageView {
  id: number;
  role: Message["role"];
  text: string;
  createdAt: string;
  /** FAQ entries the bot used for this reply (the "behind the scenes" view). */
  faqs: { id: number; question: string; questionEn: string | null }[];
  handoffReason: Message["handoffReason"];
}

/** Resolves FAQ ids to questions with a single query for the whole batch. */
export async function toMessageViews(repo: Repo, messages: readonly Message[]): Promise<MessageView[]> {
  const questions = await repo.faqs.questionsByIds(messages.flatMap((m) => m.faqIds));
  return messages.map((m) => ({
    id: m.id,
    role: m.role,
    text: m.text,
    createdAt: m.createdAt,
    faqs: m.faqIds.flatMap((id) => {
      const faq = questions.get(id);
      return faq === undefined ? [] : [{ id, ...faq }];
    }),
    handoffReason: m.handoffReason,
  }));
}
