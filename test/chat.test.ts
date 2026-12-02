import { describe, expect, it } from "vitest";
import { HANDOFF_NOTICE } from "../src/engine/decision.js";
import { createHarness, jsonPost, openSession, type Harness } from "./helpers.js";

const send = (h: Harness, cookie: string, text: unknown) => {
  const [path, init] = jsonPost("/api/chat/messages", { text }, { Cookie: cookie });
  return h.request(path, init);
};

describe("web chat session", () => {
  it("sets an HttpOnly, Secure, SameSite=Lax cookie scoped to the chat API", async () => {
    const h = createHarness();
    const res = await h.request("/api/chat/session", { method: "POST" });
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(res.status).toBe(200);
    expect(cookie).toMatch(/^sid=[0-9a-f]{64};/);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/api/chat");
  });

  it("stores only a hash of the session id", async () => {
    const h = createHarness();
    const cookie = await openSession(h);
    const sid = cookie.split("=")[1] ?? "";
    const conversations = await h.repo.conversations.list();
    expect(conversations).toHaveLength(1);
    expect(conversations[0]?.externalId).not.toBe(sid);
    expect(conversations[0]?.externalId).toMatch(/^[0-9a-f]{64}$/);
  });

  it("reuses the conversation when the cookie is sent again", async () => {
    const h = createHarness();
    const cookie = await openSession(h);
    await send(h, cookie, "hola");
    const again = await h.request("/api/chat/session", { method: "POST", headers: { Cookie: cookie } });
    const body = (await again.json()) as { messages: unknown[] };
    expect(again.headers.get("set-cookie")).toBeNull();
    expect(body.messages).toHaveLength(2);
    expect(await h.repo.conversations.list()).toHaveLength(1);
  });
});

describe("web chat messages", () => {
  it("returns the bot reply with the FAQ entries it used", async () => {
    const h = createHarness();
    const cookie = await openSession(h);
    const res = await send(h, cookie, "¿A qué hora abrís?");
    const body = (await res.json()) as {
      status: string;
      botMessage: { role: string; text: string; faqs: { id: number; question: string }[] };
    };
    expect(res.status).toBe(200);
    expect(body.status).toBe("bot");
    expect(body.botMessage.role).toBe("bot");
    expect(body.botMessage.faqs).toEqual([{ id: 1, question: "¿Cuál es el horario?" }]);
  });

  it("passes at most the last 6 messages as history, without the current question", async () => {
    const h = createHarness();
    const cookie = await openSession(h);
    for (let i = 1; i <= 5; i++) await send(h, cookie, `pregunta ${i}`);
    const last = h.engine.calls.at(-1);
    expect(last?.userText).toBe("pregunta 5");
    expect(last?.history).toHaveLength(6);
    expect(last?.history.at(-1)?.role).toBe("assistant");
    expect(last?.history.some((t) => t.content === "pregunta 5")).toBe(false);
  });

  it("hands off: the conversation becomes human and the bot stays silent afterwards", async () => {
    const h = createHarness();
    h.engine.enqueue({
      reply: "Te paso con una persona del equipo.",
      faqIds: [7],
      handoff: true,
      handoffReason: "reservation",
    });
    const cookie = await openSession(h);

    const first = (await (await send(h, cookie, "Quiero reservar")).json()) as {
      status: string;
      botMessage: { handoffReason: string; text: string };
    };
    expect(first.status).toBe("human");
    expect(first.botMessage.handoffReason).toBe("reservation");
    expect(first.botMessage.text).toBe(`Te paso con una persona del equipo.\n\n${HANDOFF_NOTICE}`);

    const second = (await (await send(h, cookie, "¿Seguís ahí?")).json()) as { botMessage: unknown; status: string };
    expect(second.botMessage).toBeNull();
    expect(second.status).toBe("human");
    expect(h.engine.calls).toHaveLength(1);

    const [conversation] = await h.repo.conversations.list();
    expect(conversation).toMatchObject({ status: "human", handoffReason: "reservation" });
  });

  it("rejects empty, whitespace-only, too long and malformed bodies", async () => {
    const h = createHarness();
    const cookie = await openSession(h);
    for (const text of ["", "   ", "x".repeat(501), 42, null]) {
      expect((await send(h, cookie, text)).status).toBe(400);
    }
    const [path, init] = jsonPost("/api/chat/messages", {}, { Cookie: cookie });
    expect((await h.request(path, { ...init, body: "not json" })).status).toBe(400);
    expect((await send(h, cookie, "x".repeat(500))).status).toBe(200);
    expect(h.engine.calls).toHaveLength(1);
  });

  it("rejects oversized request bodies", async () => {
    const h = createHarness();
    const cookie = await openSession(h);
    const res = await send(h, cookie, "x".repeat(10_000));
    expect(res.status).toBe(413);
  });

  it("caps the number of user messages per conversation", async () => {
    const h = createHarness();
    const cookie = await openSession(h);
    for (let i = 0; i < 40; i++) expect((await send(h, cookie, "hola")).status).toBe(200);
    const res = await send(h, cookie, "una más");
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toBe("conversation_limit");
  });

  it("enforces the per-IP rate limit and does not call the engine when limited", async () => {
    const h = createHarness({ allowRequests: () => false });
    const res = await h.request("/api/chat/session", { method: "POST", headers: { "CF-Connecting-IP": "203.0.113.9" } });
    expect(res.status).toBe(429);
    expect(h.rateLimitKeys).toEqual(["chat:203.0.113.9"]);
    expect(h.engine.calls).toHaveLength(0);
  });

  it("requires a session cookie", async () => {
    const h = createHarness();
    expect((await send(h, "", "hola")).status).toBe(401);
    expect((await send(h, `sid=${"a".repeat(64)}`, "hola")).status).toBe(401);
    expect((await send(h, "sid=not-hex", "hola")).status).toBe(401);
    expect((await h.request("/api/chat/messages")).status).toBe(401);
  });
});

describe("web chat isolation and polling", () => {
  it("never lets a visitor read or write another conversation", async () => {
    const h = createHarness();
    const alice = await openSession(h);
    const bob = await openSession(h);
    await send(h, alice, "mensaje secreto de alice");

    const bobView = await h.request("/api/chat/messages?after=0", { headers: { Cookie: bob } });
    expect(((await bobView.json()) as { messages: unknown[] }).messages).toEqual([]);

    // Client-supplied conversation ids are ignored everywhere.
    const forged = jsonPost("/api/chat/messages?conversationId=1", { text: "hola", conversationId: 1 }, { Cookie: bob });
    await h.request(...forged);
    const aliceView = await h.request("/api/chat/messages?after=0&conversationId=2", { headers: { Cookie: alice } });
    const aliceMessages = ((await aliceView.json()) as { messages: { text: string }[] }).messages;
    expect(aliceMessages.map((m) => m.text)).toEqual(["mensaje secreto de alice", "Abrimos de 8:00 a 20:00."]);
  });

  it("delivers agent replies and status changes through polling", async () => {
    const h = createHarness();
    const cookie = await openSession(h);
    const first = (await (await send(h, cookie, "hola")).json()) as { botMessage: { id: number } };
    const [conversation] = await h.repo.conversations.list();
    await h.repo.messages.add({ conversationId: conversation!.id, role: "agent", text: "Soy Marta, del equipo." });
    await h.repo.conversations.setStatus(conversation!.id, "human", null);

    const poll = await h.request(`/api/chat/messages?after=${first.botMessage.id}`, { headers: { Cookie: cookie } });
    const body = (await poll.json()) as { status: string; messages: { role: string; text: string }[] };
    expect(body.status).toBe("human");
    expect(body.messages).toEqual([expect.objectContaining({ role: "agent", text: "Soy Marta, del equipo." })]);
  });

  it("rejects an invalid after parameter", async () => {
    const h = createHarness();
    const cookie = await openSession(h);
    expect((await h.request("/api/chat/messages?after=abc", { headers: { Cookie: cookie } })).status).toBe(400);
    expect((await h.request("/api/chat/messages?after=-1", { headers: { Cookie: cookie } })).status).toBe(400);
  });
});
