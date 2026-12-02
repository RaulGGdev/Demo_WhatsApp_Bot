import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { MAX_TEXT_LENGTH, MAX_USER_MESSAGES_PER_WEB_CONVERSATION, type AppContext } from "../config.js";
import type { Conversation } from "../repo/index.js";
import { clientIp, randomHex, sha256Hex, withinRateLimit } from "../security.js";
import { processUserMessage } from "../services/chat.js";
import { toMessageViews } from "../services/views.js";

const SESSION_COOKIE = "sid";
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 3600;
const SESSION_ID_PATTERN = /^[0-9a-f]{64}$/;
const POLL_BATCH = 100;

const messageBody = z.object({ text: z.string().trim().min(1).max(MAX_TEXT_LENGTH) });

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
    if (!(await withinRateLimit(c, `chat:${clientIp(c)}`))) return tooManyRequests(c);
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

  app.post("/messages", async (c) => {
    if (!(await withinRateLimit(c, `chat:${clientIp(c)}`))) return tooManyRequests(c);
    const { repo, engine } = c.var.services;

    const conversation = await conversationFromCookie(c);
    if (!conversation) return c.json({ error: "no_session", message: "Sesión no iniciada. Recarga la página." }, 401);

    const body = messageBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_text", message: `Escribe un mensaje de 1 a ${MAX_TEXT_LENGTH} caracteres.` }, 400);
    }
    if (conversation.userMessageCount >= MAX_USER_MESSAGES_PER_WEB_CONVERSATION) {
      return c.json({ error: "conversation_limit", message: "Has alcanzado el límite de mensajes de esta demo." }, 429);
    }

    const turn = await processUserMessage({ repo, engine }, conversation, body.data.text);
    const views = await toMessageViews(repo, turn.botMessage ? [turn.userMessage, turn.botMessage] : [turn.userMessage]);
    return c.json({ status: turn.status, userMessage: views[0], botMessage: views[1] ?? null });
  });

  app.get("/messages", async (c) => {
    const { repo } = c.var.services;
    const conversation = await conversationFromCookie(c);
    if (!conversation) return c.json({ error: "no_session", message: "Sesión no iniciada. Recarga la página." }, 401);

    const after = z.coerce.number().int().min(0).safeParse(c.req.query("after") ?? "0");
    if (!after.success) return c.json({ error: "invalid_after", message: "Parámetro after no válido." }, 400);

    const messages = await repo.messages.after(conversation.id, after.data, POLL_BATCH);
    // Re-read the status: an agent may have changed it since the session was opened.
    const current: Conversation | null = await repo.conversations.get(conversation.id);
    return c.json({ status: current?.status ?? conversation.status, messages: await toMessageViews(repo, messages) });
  });

  return app;
}

function tooManyRequests(c: Context<AppContext>) {
  return c.json({ error: "rate_limited", message: "Demasiados mensajes seguidos. Espera un momento." }, 429);
}
