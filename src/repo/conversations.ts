import type { HandoffReason } from "../engine/types.js";
import { toConversation, toConversationSummary, type ConversationRow, type ConversationSummaryRow } from "./rows.js";
import type { Channel, Conversation, ConversationStatus, ConversationSummary } from "./types.js";

const LIST_LIMIT = 100;

const SUMMARY_SELECT = `
  SELECT c.*,
    (SELECT m.text FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_text,
    (SELECT m.role FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_role
  FROM conversations c`;

const LIST_ORDER = "ORDER BY (c.status = 'human') DESC, c.updated_at DESC LIMIT ?";

export function conversationRepo(db: D1Database) {
  const now = () => new Date().toISOString();

  async function find(channel: Channel, externalId: string): Promise<Conversation | null> {
    const row = await db
      .prepare("SELECT * FROM conversations WHERE channel = ? AND external_id = ?")
      .bind(channel, externalId)
      .first<ConversationRow>();
    return row ? toConversation(row) : null;
  }

  return {
    find,

    async get(id: number): Promise<Conversation | null> {
      const row = await db.prepare("SELECT * FROM conversations WHERE id = ?").bind(id).first<ConversationRow>();
      return row ? toConversation(row) : null;
    },

    /** Returns the existing conversation or creates it. Safe under concurrent calls (UNIQUE + INSERT OR IGNORE). */
    async findOrCreate(channel: Channel, externalId: string, replyTo: string | null = null): Promise<Conversation> {
      const timestamp = now();
      await db
        .prepare(
          "INSERT OR IGNORE INTO conversations (channel, external_id, reply_to, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(channel, externalId, replyTo, timestamp, timestamp)
        .run();
      const conversation = await find(channel, externalId);
      if (!conversation) throw new Error("conversation not found after insert");
      return conversation;
    },

    /** Conversations waiting for a person come first, then the most recently active. */
    async list(status?: ConversationStatus): Promise<ConversationSummary[]> {
      const statement = status
        ? db.prepare(`${SUMMARY_SELECT} WHERE c.status = ? ${LIST_ORDER}`).bind(status, LIST_LIMIT)
        : db.prepare(`${SUMMARY_SELECT} ${LIST_ORDER}`).bind(LIST_LIMIT);
      const { results } = await statement.all<ConversationSummaryRow>();
      return results.map(toConversationSummary);
    },

    async setStatus(id: number, status: ConversationStatus, reason: HandoffReason | null): Promise<void> {
      await db
        .prepare("UPDATE conversations SET status = ?, handoff_reason = ?, updated_at = ? WHERE id = ?")
        .bind(status, status === "human" ? reason : null, now(), id)
        .run();
    },

    async touch(id: number, userMessages: number): Promise<void> {
      await db
        .prepare("UPDATE conversations SET user_message_count = user_message_count + ?, updated_at = ? WHERE id = ?")
        .bind(userMessages, now(), id)
        .run();
    },
  };
}
