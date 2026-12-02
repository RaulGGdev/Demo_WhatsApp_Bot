import { Hono, type Context } from "hono";
import { MAX_TEXT_LENGTH, type AppContext } from "../config.js";
import {
  checkVerification,
  parseWebhook,
  sendWhatsAppText,
  verifySignature,
  whatsAppSenderConfig,
  WhatsAppSendError,
  type IncomingMessage,
  type WhatsAppSenderConfig,
} from "../channels/whatsapp.js";
import { DEFAULT_LANG, texts } from "../i18n.js";
import { logError } from "../log.js";
import { sha256Hex, withinRateLimit } from "../security.js";
import { processUserMessage } from "../services/chat.js";

const MAX_WEBHOOK_BYTES = 256 * 1024;
const EVENT_RETENTION_MS = 7 * 24 * 3600 * 1000;

export function whatsappRoutes() {
  const app = new Hono<AppContext>();

  // Subscription handshake from Meta.
  app.get("/", async (c) => {
    const verifyToken = c.env.WHATSAPP_VERIFY_TOKEN;
    if (!verifyToken) return c.json({ error: "whatsapp_disabled" }, 503);
    const challenge = await checkVerification(
      { mode: c.req.query("hub.mode"), token: c.req.query("hub.verify_token"), challenge: c.req.query("hub.challenge") },
      verifyToken,
    );
    return challenge === null ? c.text("Forbidden", 403) : c.text(challenge);
  });

  app.post("/", async (c) => {
    const appSecret = c.env.WHATSAPP_APP_SECRET;
    const sender = whatsAppSenderConfig(c.env);
    if (!appSecret || !sender) return c.json({ error: "whatsapp_disabled" }, 503);

    const declaredLength = Number(c.req.header("Content-Length") ?? 0);
    if (declaredLength > MAX_WEBHOOK_BYTES) return c.text("Payload too large", 413);
    const rawBody = await c.req.text();
    if (rawBody.length > MAX_WEBHOOK_BYTES) return c.text("Payload too large", 413);

    // The signature is checked against the raw bytes before anything is parsed.
    if (!(await verifySignature(rawBody, c.req.header("X-Hub-Signature-256"), appSecret))) {
      return c.text("Invalid signature", 401);
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return c.text("Bad request", 400);
    }
    const messages = parseWebhook(payload, sender.phoneNumberId);
    if (messages === null) return c.text("Bad request", 400);

    // Meta expects a fast 200; the AI call and the reply happen after the response.
    c.executionCtx.waitUntil(processMessages(c, sender, messages));
    return c.text("OK");
  });

  return app;
}

async function processMessages(c: Context<AppContext>, sender: WhatsAppSenderConfig, messages: IncomingMessage[]) {
  if (messages.length === 0) return;
  const { repo } = c.var.services;
  await repo.events.pruneOlderThan(new Date(Date.now() - EVENT_RETENTION_MS).toISOString()).catch((err) => {
    logError("event_prune_failed", err);
  });

  for (const message of messages) {
    try {
      // Webhooks are delivered at least once: the first claim wins, duplicates are dropped.
      if (await repo.events.claim(message.id)) await handleMessage(c, sender, message);
    } catch (err) {
      logError("whatsapp_message_failed", err, { status: err instanceof WhatsAppSendError ? (err.status ?? 0) : 0 });
    }
  }
}

async function handleMessage(c: Context<AppContext>, sender: WhatsAppSenderConfig, message: IncomingMessage) {
  const { repo, engine, fetchFn } = c.var.services;
  const externalId = await sha256Hex(message.from);
  if (!(await withinRateLimit(c, `wa:${externalId}`))) return;

  if (message.text === null) {
    await sendWhatsAppText(sender, message.from, texts(DEFAULT_LANG).unsupportedMedia, fetchFn);
    return;
  }
  const text = message.text.trim().slice(0, MAX_TEXT_LENGTH);
  if (text === "") return;

  // Only the hash identifies the conversation; the raw number is kept solely to be able to reply.
  const conversation = await repo.conversations.findOrCreate("whatsapp", externalId, message.from);
  const turn = await processUserMessage({ repo, engine }, conversation, text);
  if (turn.botMessage) await sendWhatsAppText(sender, message.from, turn.botMessage.text, fetchFn);
}
