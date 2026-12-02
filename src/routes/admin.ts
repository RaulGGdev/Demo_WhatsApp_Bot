import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { MAX_FAQS, type AppContext } from "../config.js";
import { maskPhone, sendWhatsAppText, whatsAppSenderConfig } from "../channels/whatsapp.js";
import { logError } from "../log.js";
import type { Conversation, ConversationSummary } from "../repo/index.js";
import { clientIp, safeEqual, withinRateLimit } from "../security.js";
import { toMessageViews } from "../services/views.js";

const MAX_AGENT_REPLY = 1000;
const MESSAGES_LIMIT = 500;

const faqBody = z.object({
  question: z.string().trim().min(3).max(200),
  // Optional English version; empty means "none".
  questionEn: z.string().trim().max(200).nullish().transform((v) => (v ? v : null)),
  answer: z.string().trim().min(3).max(1000),
  tags: z.string().trim().max(200).default(""),
});
const replyBody = z.object({ text: z.string().trim().min(1).max(MAX_AGENT_REPLY) });
const statusBody = z.object({ status: z.enum(["bot", "human"]) });
const idParam = z.coerce.number().int().positive();
const statusFilter = z.enum(["bot", "human"]).optional();

export function adminRoutes() {
  const app = new Hono<AppContext>();
  app.use(bodyLimit({ maxSize: 16 * 1024 }));

  // Bearer token auth. No ADMIN_TOKEN configured means the admin API is off.
  app.use(async (c, next) => {
    const expected = c.env.ADMIN_TOKEN;
    if (!expected) return c.json({ error: "admin_disabled" }, 503);

    const match = /^Bearer (.+)$/.exec(c.req.header("Authorization") ?? "");
    if (match?.[1] && (await safeEqual(match[1], expected))) return next();

    // Failed attempts are throttled per IP to slow down token guessing.
    if (!(await withinRateLimit(c, `admin:${clientIp(c)}`))) return c.json({ error: "rate_limited" }, 429);
    return c.json({ error: "unauthorized" }, 401);
  });

  app.get("/conversations", async (c) => {
    const filter = statusFilter.safeParse(c.req.query("status"));
    if (!filter.success) return c.json({ error: "invalid_status" }, 400);
    const list = await c.var.services.repo.conversations.list(filter.data);
    return c.json({ conversations: list.map(toConversationView) });
  });

  app.get("/conversations/:id", async (c) => {
    const { repo } = c.var.services;
    const conversation = await loadConversation(c.req.param("id"), repo);
    if (!conversation) return c.json({ error: "not_found" }, 404);
    const messages = await repo.messages.after(conversation.id, 0, MESSAGES_LIMIT);
    return c.json({ conversation: toConversationView(conversation), messages: await toMessageViews(repo, messages) });
  });

  app.post("/conversations/:id/messages", async (c) => {
    const { repo, fetchFn } = c.var.services;
    const conversation = await loadConversation(c.req.param("id"), repo);
    if (!conversation) return c.json({ error: "not_found" }, 404);
    const body = replyBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_text" }, 400);

    if (conversation.channel === "whatsapp") {
      const sender = whatsAppSenderConfig(c.env);
      if (!sender || !conversation.replyTo) return c.json({ error: "whatsapp_disabled" }, 503);
      try {
        await sendWhatsAppText(sender, conversation.replyTo, body.data.text, fetchFn);
      } catch (err) {
        logError("whatsapp_agent_send_failed", err, { status: statusOf(err) });
        return c.json({ error: "send_failed" }, 502);
      }
    }

    const message = await repo.messages.add({ conversationId: conversation.id, role: "agent", text: body.data.text });
    // A person is now in the conversation, so the bot must not talk over them.
    await repo.conversations.setStatus(conversation.id, "human", conversation.handoffReason);
    const [view] = await toMessageViews(repo, [message]);
    return c.json({ message: view }, 201);
  });

  app.post("/conversations/:id/status", async (c) => {
    const { repo } = c.var.services;
    const conversation = await loadConversation(c.req.param("id"), repo);
    if (!conversation) return c.json({ error: "not_found" }, 404);
    const body = statusBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_status" }, 400);
    await repo.conversations.setStatus(conversation.id, body.data.status, conversation.handoffReason);
    return c.json({ status: body.data.status });
  });

  app.get("/faqs", async (c) => c.json({ faqs: await c.var.services.repo.faqs.list() }));

  app.post("/faqs", async (c) => {
    const { repo } = c.var.services;
    const body = faqBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_faq", issues: issueMessages(body.error) }, 400);
    if ((await repo.faqs.count()) >= MAX_FAQS) return c.json({ error: "faq_limit", max: MAX_FAQS }, 409);
    return c.json({ faq: await repo.faqs.create(body.data) }, 201);
  });

  app.put("/faqs/:id", async (c) => {
    const id = idParam.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "not_found" }, 404);
    const body = faqBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_faq", issues: issueMessages(body.error) }, 400);
    const faq = await c.var.services.repo.faqs.update(id.data, body.data);
    return faq ? c.json({ faq }) : c.json({ error: "not_found" }, 404);
  });

  app.delete("/faqs/:id", async (c) => {
    const id = idParam.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "not_found" }, 404);
    const removed = await c.var.services.repo.faqs.remove(id.data);
    return removed ? c.body(null, 204) : c.json({ error: "not_found" }, 404);
  });

  return app;
}

async function loadConversation(rawId: string, repo: AppContext["Variables"]["services"]["repo"]) {
  const id = idParam.safeParse(rawId);
  return id.success ? repo.conversations.get(id.data) : null;
}

function issueMessages(error: z.ZodError): string[] {
  return error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
}

function statusOf(err: unknown): number {
  return typeof err === "object" && err !== null && "status" in err && typeof err.status === "number" ? err.status : 0;
}

/** Public shape of a conversation. The raw WhatsApp number and the external hash never leave the server. */
function toConversationView(c: Conversation | ConversationSummary) {
  return {
    id: c.id,
    channel: c.channel,
    label: c.channel === "whatsapp" && c.replyTo ? maskPhone(c.replyTo) : `Web #${c.id}`,
    status: c.status,
    handoffReason: c.handoffReason,
    updatedAt: c.updatedAt,
    lastText: "lastText" in c ? c.lastText : null,
    awaitingAgent: "lastRole" in c && c.status === "human" && c.lastRole !== "agent",
  };
}
