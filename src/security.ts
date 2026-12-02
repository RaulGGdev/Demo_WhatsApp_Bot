import type { Context, MiddlewareHandler } from "hono";
import type { AppContext } from "./config.js";

const encoder = new TextEncoder();

async function sha256(data: string | Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = typeof data === "string" ? encoder.encode(data) : data;
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

export async function sha256Hex(value: string): Promise<string> {
  return toHex(await sha256(value));
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomHex(byteLength: number): string {
  return toHex(crypto.getRandomValues(new Uint8Array(byteLength)));
}

/** Constant-time comparison. Both sides are hashed first so the length does not leak either. */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [da, db] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < da.length; i++) diff |= (da[i] ?? 0) ^ (db[i] ?? 0);
  return diff === 0;
}

/** HMAC-SHA256 hex digest, used to verify the WhatsApp webhook signature. */
export async function hmacSha256Hex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  return toHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(body))));
}

export function clientIp(c: Context<AppContext>): string {
  return c.req.header("CF-Connecting-IP") ?? "unknown";
}

/** Returns false when the key exceeded its quota. */
export async function withinRateLimit(c: Context<AppContext>, key: string): Promise<boolean> {
  const { success } = await c.env.RATE_LIMITER.limit({ key });
  return success;
}

/** Headers for responses produced by the Worker (static pages get theirs from public/_headers). */
export const apiSecurityHeaders: MiddlewareHandler<AppContext> = async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header("Cache-Control", "no-store");
};
