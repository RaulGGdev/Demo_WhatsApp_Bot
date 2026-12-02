import { afterEach, describe, expect, it, vi } from "vitest";
import { texts } from "../src/i18n.js";
import { sendWhatsAppText, verifySignature, WhatsAppSendError } from "../src/channels/whatsapp.js";
import {
  createHarness,
  postWebhook,
  sign,
  whatsappPayload,
  WA_ACCESS,
  WA_PHONE_ID,
  WA_SECRET,
  WA_VERIFY,
} from "./helpers.js";

afterEach(() => vi.restoreAllMocks());

const verifyUrl = (token: string, challenge = "abc123", mode = "subscribe") =>
  `/webhooks/whatsapp?hub.mode=${mode}&hub.verify_token=${encodeURIComponent(token)}&hub.challenge=${challenge}`;

describe("webhook verification (GET)", () => {
  it("echoes the challenge when the token matches", async () => {
    const res = await createHarness().request(verifyUrl(WA_VERIFY, "987654"));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("987654");
  });

  it("rejects a wrong token, a wrong mode and missing parameters", async () => {
    const h = createHarness();
    expect((await h.request(verifyUrl("nope"))).status).toBe(403);
    expect((await h.request(verifyUrl(WA_VERIFY, "1", "unsubscribe"))).status).toBe(403);
    expect((await h.request("/webhooks/whatsapp")).status).toBe(403);
  });

  it("is disabled (503) without WHATSAPP_VERIFY_TOKEN", async () => {
    const h = createHarness({ env: { WHATSAPP_VERIFY_TOKEN: undefined } });
    expect((await h.request(verifyUrl(WA_VERIFY))).status).toBe(503);
  });
});

describe("webhook signature (POST)", () => {
  const payload = whatsappPayload([{ id: "wamid.1", text: "hola" }]);
  const body = JSON.stringify(payload);
  const post = (h: ReturnType<typeof createHarness>, headers: Record<string, string>, raw = body) =>
    h.request("/webhooks/whatsapp", { method: "POST", headers, body: raw });

  it("accepts a valid signature and replies after responding", async () => {
    const h = createHarness();
    const res = await post(h, { "X-Hub-Signature-256": sign(body) });
    expect(res.status).toBe(200);
    await h.ctx.flush();
    expect(h.engine.calls).toHaveLength(1);
    expect(h.fetchCalls).toHaveLength(1);
  });

  it("rejects missing, malformed, wrong-secret and tampered signatures without side effects", async () => {
    const h = createHarness();
    const attempts: [Record<string, string>, string?][] = [
      [{}],
      [{ "X-Hub-Signature-256": "sha256=" }],
      [{ "X-Hub-Signature-256": "deadbeef" }],
      [{ "X-Hub-Signature-256": sign(body, "other-secret") }],
      [{ "X-Hub-Signature-256": sign(body) }, body.replace("hola", "adios")],
    ];
    for (const [headers, raw] of attempts) {
      expect((await post(h, headers, raw)).status).toBe(401);
    }
    await h.ctx.flush();
    expect(h.engine.calls).toHaveLength(0);
    expect(h.fetchCalls).toHaveLength(0);
    expect(await h.repo.conversations.list()).toHaveLength(0);
  });

  it("checks the signature before parsing: unsigned garbage is 401, signed garbage is 400", async () => {
    const h = createHarness();
    expect((await post(h, {}, "{not json")).status).toBe(401);
    expect((await post(h, { "X-Hub-Signature-256": sign("{not json") }, "{not json")).status).toBe(400);
    const wrongShape = JSON.stringify({ object: "page" });
    expect((await post(h, { "X-Hub-Signature-256": sign(wrongShape) }, wrongShape)).status).toBe(400);
  });

  it("is disabled (503) without the app secret or send credentials", async () => {
    for (const env of [{ WHATSAPP_APP_SECRET: undefined }, { WHATSAPP_ACCESS_TOKEN: undefined }]) {
      const h = createHarness({ env });
      expect((await post(h, { "X-Hub-Signature-256": sign(body) })).status).toBe(503);
    }
  });

  it("verifySignature compares the raw body with HMAC-SHA256", async () => {
    expect(await verifySignature("abc", sign("abc"), WA_SECRET)).toBe(true);
    expect(await verifySignature("abc", sign("abc").toUpperCase().replace("SHA256=", "sha256="), WA_SECRET)).toBe(true);
    expect(await verifySignature("abd", sign("abc"), WA_SECRET)).toBe(false);
    expect(await verifySignature("abc", undefined, WA_SECRET)).toBe(false);
  });
});

describe("message handling", () => {
  it("answers a text message and stores only the hashed number as the conversation key", async () => {
    const h = createHarness();
    const res = await postWebhook(h, whatsappPayload([{ id: "wamid.1", from: "34600111222", text: "¿Horario?" }]));
    expect(res.status).toBe(200);

    const [conversation] = await h.repo.conversations.list();
    expect(conversation).toMatchObject({ channel: "whatsapp", replyTo: "34600111222", status: "bot" });
    expect(conversation?.externalId).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(String(h.fetchCalls[0]?.init.body))).toMatchObject({
      messaging_product: "whatsapp",
      to: "34600111222",
      type: "text",
      text: { body: "Abrimos de 8:00 a 20:00." },
    });
  });

  it("processes a duplicate delivery of the same message id only once", async () => {
    const h = createHarness();
    const payload = whatsappPayload([{ id: "wamid.dup", text: "hola" }]);
    await postWebhook(h, payload);
    await postWebhook(h, payload);
    expect(h.engine.calls).toHaveLength(1);
    expect(h.fetchCalls).toHaveLength(1);
    expect(await h.repo.messages.recent(1, 10)).toHaveLength(2);
  });

  it("deduplicates repeated ids inside one delivery", async () => {
    const h = createHarness();
    await postWebhook(h, whatsappPayload([{ id: "wamid.x", text: "a" }, { id: "wamid.x", text: "a" }]));
    expect(h.fetchCalls).toHaveLength(1);
  });

  it("asks for text when the message is not text", async () => {
    const h = createHarness();
    await postWebhook(h, whatsappPayload([{ id: "wamid.img", type: "image" }]));
    expect(h.engine.calls).toHaveLength(0);
    expect(JSON.parse(String(h.fetchCalls[0]?.init.body)).text.body).toContain("solo puedo leer mensajes de texto");
  });

  it("ignores events for other phone numbers and payloads without messages", async () => {
    const h = createHarness();
    await postWebhook(h, whatsappPayload([{ id: "wamid.other", text: "hola" }], "999999"));
    await postWebhook(h, { object: "whatsapp_business_account", entry: [{ changes: [{ value: { statuses: [] } }] }] });
    expect(h.fetchCalls).toHaveLength(0);
    expect(await h.repo.conversations.list()).toHaveLength(0);
  });

  it("truncates very long text instead of sending it all to the model", async () => {
    const h = createHarness();
    await postWebhook(h, whatsappPayload([{ id: "wamid.long", text: "x".repeat(5000) }]));
    expect(h.engine.calls[0]?.userText).toHaveLength(500);
  });

  it("hands off and then stays silent on WhatsApp", async () => {
    const h = createHarness();
    h.engine.enqueue({ reply: "Te paso con el equipo.", faqIds: [], handoff: true, handoffReason: "user_request" });
    await postWebhook(h, whatsappPayload([{ id: "wamid.1", text: "Quiero hablar con una persona" }]));
    await postWebhook(h, whatsappPayload([{ id: "wamid.2", text: "¿Hola?" }]));
    expect(h.engine.calls).toHaveLength(1);
    expect(h.fetchCalls).toHaveLength(1);
    const [conversation] = await h.repo.conversations.list();
    expect(conversation).toMatchObject({ status: "human", handoffReason: "user_request" });
    expect(conversation?.lastText).toBe("¿Hola?");
  });

  it("follows the language reported by the model for the handoff notice", async () => {
    const h = createHarness();
    h.engine.enqueue({ reply: "Passing you on.", faqIds: [], handoff: true, handoffReason: "user_request", language: "en" });
    await postWebhook(h, whatsappPayload([{ id: "wamid.en", text: "I want to talk to someone" }]));
    expect(JSON.parse(String(h.fetchCalls[0]?.init.body)).text.body).toBe(`Passing you on.\n\n${texts("en").handoffNotice}`);

    const spanish = createHarness();
    spanish.engine.enqueue({ reply: "Un momento.", faqIds: [], handoff: true, handoffReason: "user_request" });
    await postWebhook(spanish, whatsappPayload([{ id: "wamid.es", text: "Hola" }]));
    expect(JSON.parse(String(spanish.fetchCalls[0]?.init.body)).text.body).toContain(texts("es").handoffNotice);
  });

  it("drops messages from a sender over the rate limit", async () => {
    const h = createHarness({ allowRequests: () => false });
    await postWebhook(h, whatsappPayload([{ id: "wamid.1", text: "hola" }]));
    expect(h.engine.calls).toHaveLength(0);
    expect(h.rateLimitKeys[0]).toMatch(/^wa:[0-9a-f]{64}$/);
  });

  it("logs a failed send without the token or the phone number, and keeps going", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const h = createHarness({ fetchStatus: 401 });
    await postWebhook(h, whatsappPayload([{ id: "wamid.1", from: "34600111222", text: "hola" }]));
    const logged = error.mock.calls.flat().join(" ");
    expect(logged).toContain("whatsapp_message_failed");
    expect(logged).not.toContain(WA_ACCESS);
    expect(logged).not.toContain("34600111222");
  });
});

describe("sendWhatsAppText", () => {
  const config = { accessToken: WA_ACCESS, phoneNumberId: WA_PHONE_ID, graphVersion: "v26.0" };

  it("builds the Graph API request", async () => {
    const calls: [string, RequestInit][] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return new Response("{}");
    }) as unknown as typeof fetch;

    await sendWhatsAppText(config, "34600111222", "Hola", fetchFn);

    const [url, init] = calls[0] ?? ["", {}];
    expect(url).toBe(`https://graph.facebook.com/v26.0/${WA_PHONE_ID}/messages`);
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ Authorization: `Bearer ${WA_ACCESS}`, "Content-Type": "application/json" });
    expect(JSON.parse(String(init.body))).toEqual({
      messaging_product: "whatsapp",
      to: "34600111222",
      type: "text",
      text: { body: "Hola" },
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("throws errors that contain only the HTTP status", async () => {
    const leaky = (async () =>
      new Response(JSON.stringify({ error: { message: `bad token ${WA_ACCESS}` } }), { status: 401 })) as typeof fetch;
    const err = await sendWhatsAppText(config, "34600111222", "Hola", leaky).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WhatsAppSendError);
    expect(String((err as Error).message)).toBe("WhatsApp send failed (HTTP 401)");
    expect(JSON.stringify(err)).not.toContain(WA_ACCESS);
  });

  it("maps network failures to a generic error without the original message", async () => {
    const down = (async () => {
      throw new TypeError(`fetch failed for ${WA_ACCESS}`);
    }) as typeof fetch;
    const err = (await sendWhatsAppText(config, "1", "x", down).catch((e: unknown) => e)) as WhatsAppSendError;
    expect(err.status).toBeNull();
    expect(err.message).not.toContain(WA_ACCESS);
  });

  it("refuses a Graph version or phone id that could alter the URL", async () => {
    const never = (async () => new Response()) as typeof fetch;
    await expect(sendWhatsAppText({ ...config, graphVersion: "v1/../evil" }, "1", "x", never)).rejects.toThrow();
    await expect(sendWhatsAppText({ ...config, phoneNumberId: "1/../2" }, "1", "x", never)).rejects.toThrow();
  });
});
