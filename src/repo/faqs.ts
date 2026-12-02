import { toFaq, type FaqRow } from "./rows.js";
import type { Faq, FaqInput, FaqQuestions } from "./types.js";

export function faqRepo(db: D1Database) {
  const now = () => new Date().toISOString();

  return {
    async list(): Promise<Faq[]> {
      const { results } = await db.prepare("SELECT * FROM faqs ORDER BY id").all<FaqRow>();
      return results.map(toFaq);
    },

    async get(id: number): Promise<Faq | null> {
      const row = await db.prepare("SELECT * FROM faqs WHERE id = ?").bind(id).first<FaqRow>();
      return row ? toFaq(row) : null;
    },

    async count(): Promise<number> {
      const row = await db.prepare("SELECT COUNT(*) AS n FROM faqs").first<{ n: number }>();
      return row?.n ?? 0;
    },

    async create(input: FaqInput): Promise<Faq> {
      const row = await db
        .prepare("INSERT INTO faqs (question, question_en, answer, tags, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING *")
        .bind(input.question, input.questionEn, input.answer, input.tags, now())
        .first<FaqRow>();
      if (!row) throw new Error("faq insert returned no row");
      return toFaq(row);
    },

    async update(id: number, input: FaqInput): Promise<Faq | null> {
      const row = await db
        .prepare("UPDATE faqs SET question = ?, question_en = ?, answer = ?, tags = ?, updated_at = ? WHERE id = ? RETURNING *")
        .bind(input.question, input.questionEn, input.answer, input.tags, now(), id)
        .first<FaqRow>();
      return row ? toFaq(row) : null;
    },

    async remove(id: number): Promise<boolean> {
      const result = await db.prepare("DELETE FROM faqs WHERE id = ?").bind(id).run();
      return result.meta.changes > 0;
    },

    /** Questions for the given ids, used to show which entries a reply was based on. */
    async questionsByIds(ids: readonly number[]): Promise<Map<number, FaqQuestions>> {
      const unique = [...new Set(ids)];
      if (unique.length === 0) return new Map();
      const placeholders = unique.map(() => "?").join(", ");
      const { results } = await db
        .prepare(`SELECT id, question, question_en FROM faqs WHERE id IN (${placeholders})`)
        .bind(...unique)
        .all<{ id: number; question: string; question_en: string | null }>();
      return new Map(results.map((r) => [r.id, { question: r.question, questionEn: r.question_en }]));
    },
  };
}
