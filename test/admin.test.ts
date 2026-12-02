import { describe, expect, it } from "vitest";
import { adminHeaders, createHarness, jsonPost, WA_ACCESS, type Harness } from "./helpers.js";

const adminJson = (path: string, body: unknown, method = "POST"): [string, RequestInit] => {
  const [p, init] = jsonPost(path, body, adminHeaders);
  return [p, { ...init, method }];
};

describe("admin authentication", () => {
  it("answers 503 on every admin route when ADMIN_TOKEN is not configured", async () => {
    const h = createHarness({ env: { ADMIN_TOKEN: undefined } });
    for (const headers of [adminHeaders, {}]) {
      const res = await h.request("/api/admin/conversations", { headers });
      expect(res.status).toBe(503);
    }
  });

  it("rejects missing, malformed and wrong tokens with 401", async () => {
    const h = createHarness();
    const bad: Record<string, string>[] = [
      {},
      { Authorization: "Bearer " },
      { Authorization: "Bearer wrong-token" },
      { Authorization: adminHeaders.Authorization.replace("Bearer ", "Basic ") },
      { Authorization: `${adminHeaders.Authorization}x` },
    ];
    for (const headers of bad) {
      expect((await h.request("/api/admin/conversations", { headers })).status).toBe(401);
    }
  });

  it("throttles repeated failed attempts per IP but never throttles valid tokens", async () => {
    const limited = createHarness({ allowRequests: () => false });
    const failed = await limited.request("/api/admin/faqs", { headers: { "CF-Connecting-IP": "198.51.100.4" } });
    expect(failed.status).toBe(429);
    expect(limited.rateLimitKeys).toEqual(["admin:198.51.100.4"]);

    const ok = await limited.request("/api/admin/faqs", { headers: adminHeaders });
    expect(ok.status).toBe(200);
    expect(limited.rateLimitKeys).toHaveLength(1);
  });

  it("protects every route", async () => {
    const h = createHarness();
    const routes: [string, string][] = [
      ["GET", "/api/admin/conversations"],
      ["GET", "/api/admin/conversations/1"],
      ["POST", "/api/admin/conversations/1/messages"],
      ["POST", "/api/admin/conversations/1/status"],
      ["GET", "/api/admin/faqs"],
      ["POST", "/api/admin/faqs"],
      ["PUT", "/api/admin/faqs/1"],
      ["DELETE", "/api/admin/faqs/1"],
    ];
    for (const [method, path] of routes) {
      expect((await h.request(path, { method })).status, `${method} ${path}`).toBe(401);
    }
  });
});

async function seedWebHandoff(h: Harness) {
  const conversation = await h.repo.conversations.findOrCreate("web", "hash-a");
  const waiting = await h.repo.conversations.findOrCreate("web", "hash-b");
  await h.repo.messages.add({ conversationId: waiting.id, role: "user", text: "Esto es inaceptable" });
  await h.repo.conversations.setStatus(waiting.id, "human", "complaint");
  return { quiet: conversation, waiting };
}

describe("admin conversations", () => {
  it("lists waiting conversations first and hides internal identifiers", async () => {
    const h = createHarness();
    const { waiting } = await seedWebHandoff(h);
    const wa = await h.repo.conversations.findOrCreate("whatsapp", "hash-wa", "34600111222");

    const res = await h.request("/api/admin/conversations", { headers: adminHeaders });
    const text = await res.text();
    const body = JSON.parse(text) as { conversations: { id: number; label: string; awaitingAgent: boolean }[] };
    expect(body.conversations[0]).toMatchObject({ id: waiting.id, awaitingAgent: true });
    expect(body.conversations.find((c) => c.id === wa.id)?.label).toBe("WhatsApp ···222");
    expect(text).not.toContain("34600111222");
    expect(text).not.toContain("hash-wa");
  });

  it("filters by status and validates the filter", async () => {
    const h = createHarness();
    await seedWebHandoff(h);
    const res = await h.request("/api/admin/conversations?status=human", { headers: adminHeaders });
    expect(((await res.json()) as { conversations: unknown[] }).conversations).toHaveLength(1);
    expect((await h.request("/api/admin/conversations?status=x", { headers: adminHeaders })).status).toBe(400);
  });

  it("returns 404 for unknown or malformed ids", async () => {
    const h = createHarness();
    for (const id of ["999", "abc", "-1"]) {
      expect((await h.request(`/api/admin/conversations/${id}`, { headers: adminHeaders })).status).toBe(404);
    }
  });

  it("stores a web agent reply, takes over the conversation and makes it pollable", async () => {
    const h = createHarness();
    const conversation = await h.repo.conversations.findOrCreate("web", "hash-a");
    const res = await h.request(...adminJson(`/api/admin/conversations/${conversation.id}/messages`, { text: "Hola, soy Marta" }));
    expect(res.status).toBe(201);
    expect(h.fetchCalls).toHaveLength(0);
    expect(await h.repo.conversations.get(conversation.id)).toMatchObject({ status: "human" });
    expect(await h.repo.messages.after(conversation.id, 0, 10)).toEqual([
      expect.objectContaining({ role: "agent", text: "Hola, soy Marta" }),
    ]);
  });

  it("sends a WhatsApp agent reply through the Cloud API and stores it only on success", async () => {
    const h = createHarness();
    const wa = await h.repo.conversations.findOrCreate("whatsapp", "hash-wa", "34600111222");
    const ok = await h.request(...adminJson(`/api/admin/conversations/${wa.id}/messages`, { text: "Hola" }));
    expect(ok.status).toBe(201);
    expect(h.fetchCalls).toHaveLength(1);
    expect(JSON.parse(String(h.fetchCalls[0]?.init.body))).toMatchObject({ to: "34600111222", text: { body: "Hola" } });

    const failing = createHarness({ fetchStatus: 400 });
    const wa2 = await failing.repo.conversations.findOrCreate("whatsapp", "hash-wa", "34600111222");
    const res = await failing.request(...adminJson(`/api/admin/conversations/${wa2.id}/messages`, { text: "Hola" }));
    expect(res.status).toBe(502);
    expect(await failing.repo.messages.after(wa2.id, 0, 10)).toEqual([]);
  });

  it("returns 503 for a WhatsApp reply when sending is not configured", async () => {
    const h = createHarness({ env: { WHATSAPP_ACCESS_TOKEN: undefined } });
    const wa = await h.repo.conversations.findOrCreate("whatsapp", "hash-wa", "34600111222");
    const res = await h.request(...adminJson(`/api/admin/conversations/${wa.id}/messages`, { text: "Hola" }));
    expect(res.status).toBe(503);
  });

  it("validates agent replies", async () => {
    const h = createHarness();
    const c = await h.repo.conversations.findOrCreate("web", "hash-a");
    for (const text of ["", "  ", "x".repeat(1001), 5]) {
      expect((await h.request(...adminJson(`/api/admin/conversations/${c.id}/messages`, { text }))).status).toBe(400);
    }
  });

  it("hands a conversation back to the bot and the bot answers again", async () => {
    const h = createHarness();
    const { waiting } = await seedWebHandoff(h);
    const res = await h.request(...adminJson(`/api/admin/conversations/${waiting.id}/status`, { status: "bot" }));
    expect(res.status).toBe(200);
    expect(await h.repo.conversations.get(waiting.id)).toMatchObject({ status: "bot", handoffReason: null });
    expect((await h.request(...adminJson(`/api/admin/conversations/${waiting.id}/status`, { status: "x" }))).status).toBe(400);
  });

  it("never reveals the access token in any admin response", async () => {
    const h = createHarness({ fetchStatus: 401 });
    const wa = await h.repo.conversations.findOrCreate("whatsapp", "hash-wa", "34600111222");
    const res = await h.request(...adminJson(`/api/admin/conversations/${wa.id}/messages`, { text: "Hola" }));
    expect(await res.text()).not.toContain(WA_ACCESS);
  });
});

describe("admin FAQ CRUD", () => {
  const valid = { question: "¿Tenéis cargadores?", questionEn: "Do you have chargers?", answer: "Sí, en la barra.", tags: "cargador,enchufe" };

  it("creates, lists, updates and deletes entries", async () => {
    const h = createHarness();
    const created = await h.request(...adminJson("/api/admin/faqs", valid));
    expect(created.status).toBe(201);
    const { faq } = (await created.json()) as { faq: { id: number } };

    const updated = await h.request(...adminJson(`/api/admin/faqs/${faq.id}`, { ...valid, answer: "Sí, en todas las mesas." }, "PUT"));
    expect(((await updated.json()) as { faq: { answer: string } }).faq.answer).toBe("Sí, en todas las mesas.");

    const list = (await (await h.request("/api/admin/faqs", { headers: adminHeaders })).json()) as { faqs: unknown[] };
    expect(list.faqs).toHaveLength(20);

    const removed = await h.request(`/api/admin/faqs/${faq.id}`, { method: "DELETE", headers: adminHeaders });
    expect(removed.status).toBe(204);
    expect((await h.request(`/api/admin/faqs/${faq.id}`, { method: "DELETE", headers: adminHeaders })).status).toBe(404);
  });

  it("stores the optional English question and normalizes empty values to null", async () => {
    const h = createHarness();
    const created = (await (await h.request(...adminJson("/api/admin/faqs", valid))).json()) as { faq: { id: number; questionEn: string | null } };
    expect(created.faq.questionEn).toBe("Do you have chargers?");

    for (const questionEn of ["", "   ", null, undefined]) {
      const res = await h.request(...adminJson(`/api/admin/faqs/${created.faq.id}`, { ...valid, questionEn }, "PUT"));
      expect(((await res.json()) as { faq: { questionEn: string | null } }).faq.questionEn).toBeNull();
    }
    const tooLong = await h.request(...adminJson("/api/admin/faqs", { ...valid, questionEn: "q".repeat(201) }));
    expect(tooLong.status).toBe(400);
  });

  it("seeds English questions for the sample entries (migration 0003)", async () => {
    const h = createHarness();
    const faqs = await h.repo.faqs.list();
    expect(faqs).toHaveLength(19);
    expect(faqs.every((f) => f.questionEn && f.questionEn !== f.question)).toBe(true);
  });

  it("validates lengths and types", async () => {
    const h = createHarness();
    const invalid = [
      { ...valid, question: "ab" },
      { ...valid, question: "q".repeat(201) },
      { ...valid, answer: "" },
      { ...valid, answer: "a".repeat(1001) },
      { ...valid, tags: "t".repeat(201) },
      { answer: "sin pregunta" },
      { question: 5, answer: "x".repeat(5) },
    ];
    for (const body of invalid) {
      expect((await h.request(...adminJson("/api/admin/faqs", body))).status).toBe(400);
    }
    expect((await h.request(...adminJson("/api/admin/faqs/999", valid, "PUT"))).status).toBe(404);
    expect((await h.request(...adminJson("/api/admin/faqs/abc", valid, "PUT"))).status).toBe(404);
  });

  it("stores hostile text verbatim and safely (prepared statements)", async () => {
    const h = createHarness();
    const evil = { question: "'); DROP TABLE faqs;--", answer: "<script>alert(1)</script>", tags: "" };
    const res = await h.request(...adminJson("/api/admin/faqs", evil));
    expect(res.status).toBe(201);
    expect(await h.repo.faqs.count()).toBe(20);
  });

  it("refuses to grow beyond the FAQ limit", async () => {
    const h = createHarness();
    for (let i = 19; i < 100; i++) await h.repo.faqs.create({ ...valid, question: `Pregunta ${i}` });
    expect((await h.request(...adminJson("/api/admin/faqs", valid))).status).toBe(409);
  });
});
