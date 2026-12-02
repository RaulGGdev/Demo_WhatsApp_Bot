import { toMessage, type MessageRow } from "./rows.js";
import type { Message, NewMessage } from "./types.js";

export function messageRepo(db: D1Database) {
  return {
    async add(input: NewMessage): Promise<Message> {
      const row = await db
        .prepare(
          `INSERT INTO messages (conversation_id, role, text, faq_ids_json, handoff_reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?) RETURNING *`,
        )
        .bind(
          input.conversationId,
          input.role,
          input.text,
          JSON.stringify(input.faqIds ?? []),
          input.handoffReason ?? null,
          new Date().toISOString(),
        )
        .first<MessageRow>();
      if (!row) throw new Error("message insert returned no row");
      return toMessage(row);
    },

    /** Last `limit` messages, oldest first. */
    async recent(conversationId: number, limit: number): Promise<Message[]> {
      const { results } = await db
        .prepare("SELECT * FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT ?")
        .bind(conversationId, limit)
        .all<MessageRow>();
      return results.map(toMessage).reverse();
    },

    async after(conversationId: number, afterId: number, limit: number): Promise<Message[]> {
      const { results } = await db
        .prepare("SELECT * FROM messages WHERE conversation_id = ? AND id > ? ORDER BY id LIMIT ?")
        .bind(conversationId, afterId, limit)
        .all<MessageRow>();
      return results.map(toMessage);
    },
  };
}
