import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { DEFAULT_LANG, langSchema, parseLang, texts, type Lang } from "../i18n.js";
import { MAX_TEXT_LENGTH, MAX_USER_MESSAGES_PER_WEB_CONVERSATION, type AppContext } from "../config.js";
import type { Conversation } from "../repo/index.js";
import { clientIp, randomHex, sha256Hex, withinRateLimit } from "../security.js";
import { processUserMessage } from "../services/chat.js";
import { toMessageViews } from "../services/views.js";

const SESSION_COOKIE = "sid";
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 3600;
const SESSION_ID_PATTERN = /^[0-9a-f]{64}$/;
const POLL_BATCH = 100;

const messageBody = z.object({
  text: z.string().trim().min(1).max(MAX_TEXT_LENGTH),
  /** UI language: picks the language of the fixed texts (handoff notice, fallback, errors). */
  lang: langSchema.default(DEFAULT_LANG),
});

/** Language for responses to requests without a body: the optional `lang` query parameter, Spanish by default. */
const queryLang = (c: Context<AppContext>): Lang => parseLang(c.req.query("lang"));

export function chatRoutes() {
  const app = new Hono<AppContext>();
  app.use(bodyLimit({ maxSize: 4 * 1024 }));

  // The conversation is always derived from the session cookie, never from a client-supplied id.
  async function conversationFromCookie(c: Context<AppContext>) {
    const { repo } = c.var.services;
    const sid = getCookie(c, SESSION_COOKIE);
    if (!sid || !SESSION_ID_PATTERN.test(sid)) return null;
    return repo.conversations.find("web", await sha256Hex(sid));
  }

  app.post("/session", async (c) => {
    if (!(await withinRateLimit(c, `chat:${clientIp(c)}`))) return tooManyRequests(c, queryLang(c));
    const { repo } = c.var.services;

    let conversation = await conversationFromCookie(c);
    if (!conversation) {
      const sid = randomHex(32);
      conversation = await repo.conversations.findOrCreate("web", await sha256Hex(sid));
      setCookie(c, SESSION_COOKIE, sid, {
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
        path: "/api/chat",
        maxAge: SESSION_MAX_AGE_SECONDS,
      });
    }
    const messages = await repo.messages.recent(conversation.id, 50);
    return c.json({ status: conversation.status, messages: await toMessageViews(repo, messages) });
  });

  // Public list of the questions the bot can answer (no answers, no tags), so testers know what to ask.
  app.get("/faqs", async (c) => {
    if (!(await withinRateLimit(c, `chat:${clientIp(c)}`))) return tooManyRequests(c, queryLang(c));
    const faqs = await c.var.services.repo.faqs.list();
    return c.json({ faqs: faqs.map(({ id, question, questionEn }) => ({ id, question, questionEn })) });
  });

  app.post("/messages", async (c) => {
    const raw: unknown = await c.req.json().catch(() => null);
    const body = messageBody.safeParse(raw);
    // The language of an error comes from the body when it is valid, otherwise from the query string.
    const errorLang = body.success ? body.data.lang : parseLang(isRecord(raw) ? raw.lang : c.req.query("lang"));
    const t = texts(errorLang);

    if (!(await withinRateLimit(c, `chat:${clientIp(c)}`))) return tooManyRequests(c, errorLang);
    const { repo, engine } = c.var.services;

    const conversation = await conversationFromCookie(c);
    if (!conversation) return c.json({ error: "no_session", message: t.noSession }, 401);

    if (!body.success) {
      const langIssue = body.error.issues.some((i) => i.path[0] === "lang");
      return langIssue
        ? c.json({ error: "invalid_lang", message: t.invalidLang }, 400)
        : c.json({ error: "invalid_text", message: t.invalidText(MAX_TEXT_LENGTH) }, 400);
    }
    if (conversation.userMessageCount >= MAX_USER_MESSAGES_PER_WEB_CONVERSATION) {
      return c.json({ error: "conversation_limit", message: t.conversationLimit }, 429);
    }

    const turn = await processUserMessage({ repo, engine }, conversation, body.data.text, body.data.lang);
    const views = await toMessageViews(repo, turn.botMessage ? [turn.userMessage, turn.botMessage] : [turn.userMessage]);
    return c.json({ status: turn.status, userMessage: views[0], botMessage: views[1] ?? null });
  });

  app.get("/messages", async (c) => {
    const { repo } = c.var.services;
    const conversation = await conversationFromCookie(c);
    if (!conversation) return c.json({ error: "no_session", message: texts(queryLang(c)).noSession }, 401);

    const after = z.coerce.number().int().min(0).safeParse(c.req.query("after") ?? "0");
    if (!after.success) return c.json({ error: "invalid_after", message: texts(queryLang(c)).invalidAfter }, 400);

    const messages = await repo.messages.after(conversation.id, after.data, POLL_BATCH);
    // Re-read the status: an agent may have changed it since the session was opened.
    const current: Conversation | null = await repo.conversations.get(conversation.id);
    return c.json({ status: current?.status ?? conversation.status, messages: await toMessageViews(repo, messages) });
  });

  return app;
}

function tooManyRequests(c: Context<AppContext>, lang: Lang) {
  return c.json({ error: "rate_limited", message: texts(lang).rateLimited }, 429);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
