import { HISTORY_TURNS } from "../config.js";
import { HANDOFF_NOTICE } from "../engine/decision.js";
import type { AnswerEngine, HistoryTurn } from "../engine/types.js";
import type { Conversation, Message, Repo } from "../repo/index.js";

export interface TurnResult {
  userMessage: Message;
  /** Null when a person owns the conversation: the bot stays silent. */
  botMessage: Message | null;
  status: Conversation["status"];
}

/**
 * One user turn, shared by every channel: store the message, ask the engine, store the reply,
 * and flip the conversation to human on handoff.
 */
export async function processUserMessage(
  deps: { repo: Repo; engine: AnswerEngine },
  conversation: Conversation,
  text: string,
): Promise<TurnResult> {
  const { repo, engine } = deps;

  // History is read before storing the new message so it never contains the question twice.
  const history = conversation.status === "bot" ? await recentHistory(repo, conversation.id) : [];
  const userMessage = await repo.messages.add({ conversationId: conversation.id, role: "user", text });
  await repo.conversations.touch(conversation.id, 1);

  if (conversation.status === "human") {
    return { userMessage, botMessage: null, status: "human" };
  }

  const faqs = await repo.faqs.list();
  const decision = await engine.answer({ faqs, history, userText: text });

  const botMessage = await repo.messages.add({
    conversationId: conversation.id,
    role: "bot",
    text: decision.handoff ? `${decision.reply}\n\n${HANDOFF_NOTICE}` : decision.reply,
    faqIds: decision.faqIds,
    ...(decision.handoff && decision.handoffReason ? { handoffReason: decision.handoffReason } : {}),
  });

  if (decision.handoff) {
    await repo.conversations.setStatus(conversation.id, "human", decision.handoffReason ?? "no_answer");
  }
  return { userMessage, botMessage, status: decision.handoff ? "human" : "bot" };
}

async function recentHistory(repo: Repo, conversationId: number): Promise<HistoryTurn[]> {
  const messages = await repo.messages.recent(conversationId, HISTORY_TURNS);
  return messages.map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.text }));
}
