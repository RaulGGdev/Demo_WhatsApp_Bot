export function eventRepo(db: D1Database) {
  return {
    /** Atomically records an event id. Returns false when it was already processed. */
    async claim(id: string): Promise<boolean> {
      const result = await db
        .prepare("INSERT OR IGNORE INTO processed_events (id, created_at) VALUES (?, ?)")
        .bind(id, new Date().toISOString())
        .run();
      return result.meta.changes > 0;
    },

    async pruneOlderThan(isoTimestamp: string): Promise<void> {
      await db.prepare("DELETE FROM processed_events WHERE created_at < ?").bind(isoTimestamp).run();
    },
  };
}
