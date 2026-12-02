import { z } from "zod";
import type { AppEnv } from "../config.js";
import { hmacSha256Hex, safeEqual } from "../security.js";

const SEND_TIMEOUT_MS = 10_000;
const GRAPH_VERSION_PATTERN = /^v\d+\.\d+$/;
const PHONE_NUMBER_ID_PATTERN = /^\d{5,20}$/;

export const UNSUPPORTED_MEDIA_REPLY =
  "Por ahora solo puedo leer mensajes de texto. ¿Puedes escribirme tu consulta?";

/** Verifies `X-Hub-Signature-256` (HMAC-SHA256 of the raw body, keyed with the Meta app secret). */
export async function verifySignature(rawBody: string, header: string | undefined, appSecret: string): Promise<boolean> {
  const prefix = "sha256=";
  if (!header?.startsWith(prefix)) return false;
  const expected = await hmacSha256Hex(appSecret, rawBody);
  return safeEqual(header.slice(prefix.length).toLowerCase(), expected);
}

/** Answers the webhook subscription handshake. Returns the challenge to echo, or null to reject. */
export async function checkVerification(
  query: { mode?: string; token?: string; challenge?: string },
  verifyToken: string,
): Promise<string | null> {
  if (query.mode !== "subscribe" || query.token === undefined || query.challenge === undefined) return null;
  return (await safeEqual(query.token, verifyToken)) ? query.challenge : null;
}

const webhookSchema = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              value: z.object({
                metadata: z.object({ phone_number_id: z.string() }).optional(),
                messages: z
                  .array(
                    z.object({
                      id: z.string().min(1),
                      from: z.string().min(1),
                      type: z.string(),
                      text: z.object({ body: z.string() }).optional(),
                    }),
                  )
                  .optional(),
              }),
            }),
          )
          .default([]),
      }),
    )
    .default([]),
});

export interface IncomingMessage {
  id: string;
  from: string;
  /** Present only for text messages. */
  text: string | null;
}

/** Extracts the messages addressed to `phoneNumberId`. Status updates and other numbers are ignored. */
export function parseWebhook(payload: unknown, phoneNumberId: string): IncomingMessage[] | null {
  const parsed = webhookSchema.safeParse(payload);
  if (!parsed.success) return null;
  return parsed.data.entry.flatMap((entry) =>
    entry.changes.flatMap(({ value }) => {
      if (value.metadata?.phone_number_id !== phoneNumberId) return [];
      return (value.messages ?? []).map((m) => ({
        id: m.id,
        from: m.from,
        text: m.type === "text" && m.text ? m.text.body : null,
      }));
    }),
  );
}

export interface WhatsAppSenderConfig {
  accessToken: string;
  phoneNumberId: string;
  graphVersion: string;
}

/** Sender settings, or null when sending is not configured (the WhatsApp channel is then off). */
export function whatsAppSenderConfig(env: AppEnv): WhatsAppSenderConfig | null {
  if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) return null;
  return {
    accessToken: env.WHATSAPP_ACCESS_TOKEN,
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
    graphVersion: env.GRAPH_API_VERSION,
  };
}

export class WhatsAppSendError extends Error {
  constructor(readonly status: number | null) {
    super(status === null ? "WhatsApp send failed (network or timeout)" : `WhatsApp send failed (HTTP ${status})`);
    this.name = "WhatsAppSendError";
  }
}

/**
 * Sends a text message through the Cloud API. Errors carry only the HTTP status:
 * the request URL, token, recipient and response body are never included.
 */
export async function sendWhatsAppText(
  config: WhatsAppSenderConfig,
  to: string,
  body: string,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  if (!GRAPH_VERSION_PATTERN.test(config.graphVersion) || !PHONE_NUMBER_ID_PATTERN.test(config.phoneNumberId)) {
    throw new Error("Invalid WhatsApp configuration");
  }
  let response: Response;
  try {
    response = await fetchFn(`https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body } }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch {
    throw new WhatsAppSendError(null);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new WhatsAppSendError(response.status);
  }
  await response.body?.cancel();
}

/** Masked label for the admin UI, e.g. "WhatsApp ···4567". */
export function maskPhone(phone: string): string {
  return `WhatsApp ···${phone.slice(-3)}`;
}
