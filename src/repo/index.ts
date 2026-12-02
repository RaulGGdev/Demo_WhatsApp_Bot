import { conversationRepo } from "./conversations.js";
import { eventRepo } from "./events.js";
import { faqRepo } from "./faqs.js";
import { messageRepo } from "./messages.js";

/** All D1 access goes through here, with prepared statements only. */
export function createRepo(db: D1Database) {
  return {
    faqs: faqRepo(db),
    conversations: conversationRepo(db),
    messages: messageRepo(db),
    events: eventRepo(db),
  };
}

export type Repo = ReturnType<typeof createRepo>;
export type * from "./types.js";
