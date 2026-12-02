import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { createApp } from "../src/index.js";
import type { AppEnv } from "../src/config.js";
import type { AnswerEngine, AnswerInput, BotDecision } from "../src/engine/types.js";
import { createRepo, type Repo } from "../src/repo/index.js";

/** Minimal D1 double on top of node:sqlite, so the real repo SQL and migrations run in tests. */
class FakeStatement {
  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
    private readonly params: SQLInputValue[] = [],
  ) {}

  bind(...params: unknown[]) {
    return new FakeStatement(this.db, this.sql, params as SQLInputValue[]);
  }

  async first() {
    return this.db.prepare(this.sql).get(...this.params) ?? null;
  }

  async all() {
    return { success: true, results: this.db.prepare(this.sql).all(...this.params), meta: {} };
  }

  async run() {
    const info = this.db.prepare(this.sql).run(...this.params);
    return { success: true, meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
  }
}

export function createFakeD1(): D1Database {
  const db = new DatabaseSync(":memory:");
  for (const file of ["0001_init.sql", "0002_seed_faqs.sql", "0003_faq_question_en.sql"]) {
    db.exec(readFileSync(join(import.meta.dirname, "..", "migrations", file), "utf8"));
  }
  return { prepare: (sql: string) => new FakeStatement(db, sql) } as unknown as D1Database;
}

/** Engine double: returns the next scripted decision, or a plain answer citing FAQ 1. */
export class ScriptedEngine implements AnswerEngine {
  readonly calls: AnswerInput[] = [];
  private readonly queue: BotDecision[] = [];

  enqueue(decision: BotDecision): this {
    this.queue.push(decision);
    return this;
  }

  async answer(input: AnswerInput): Promise<BotDecision> {
    this.calls.push(input);
    return this.queue.shift() ?? { reply: "Abrimos de 8:00 a 20:00.", faqIds: [1], handoff: false };
  }
}

export const ADMIN_TOKEN = "test-admin-token-0123456789";
export const WA_SECRET = "test-app-secret";
export const WA_VERIFY = "test-verify-token";
export const WA_ACCESS = "EAAB-super-secret-access-token";
export const WA_PHONE_ID = "1234567890";

export interface FetchCall {
  url: string;
  init: RequestInit;
}

export class FakeExecutionContext {
  private readonly pending: Promise<unknown>[] = [];
  waitUntil(promise: Promise<unknown>) {
    this.pending.push(promise);
  }
  passThroughOnException() {}
  async flush() {
    await Promise.all(this.pending);
  }
}

export interface HarnessOptions {
  env?: Partial<AppEnv>;
  fetchStatus?: number;
  allowRequests?: () => boolean;
}

export function createHarness(options: HarnessOptions = {}) {
  const db = createFakeD1();
  const repo: Repo = createRepo(db);
  const engine = new ScriptedEngine();
  const fetchCalls: FetchCall[] = [];
  const rateLimitKeys: string[] = [];

  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    fetchCalls.push({ url: String(url), init: init ?? {} });
    return new Response("{}", { status: options.fetchStatus ?? 200 });
  }) as typeof fetch;

  const env: AppEnv = {
    DB: db,
    AI: { run: async () => ({}) } as unknown as Ai,
    RATE_LIMITER: {
      limit: async ({ key }: { key: string }) => {
        rateLimitKeys.push(key);
        return { success: options.allowRequests?.() ?? true };
      },
    } as RateLimit,
    AI_MODEL: "test-model",
    GRAPH_API_VERSION: "v26.0",
    ADMIN_TOKEN,
    WHATSAPP_VERIFY_TOKEN: WA_VERIFY,
    WHATSAPP_APP_SECRET: WA_SECRET,
    WHATSAPP_ACCESS_TOKEN: WA_ACCESS,
    WHATSAPP_PHONE_NUMBER_ID: WA_PHONE_ID,
    ...options.env,
  };

  const app = createApp(() => ({ repo, engine, fetchFn }));
  const ctx = new FakeExecutionContext();

  const request = (path: string, init?: RequestInit) =>
    app.request(path, init, env, ctx as unknown as ExecutionContext);

  return { app, request, repo, engine, fetchCalls, rateLimitKeys, ctx, env };
}

export type Harness = ReturnType<typeof createHarness>;

export function jsonPost(path: string, body: unknown, headers: Record<string, string> = {}): [string, RequestInit] {
  return [
    path,
    { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) },
  ];
}

/** Opens a web session and returns the cookie header to send back. */
export async function openSession(h: Harness): Promise<string> {
  const res = await h.request("/api/chat/session", { method: "POST" });
  const setCookie = res.headers.get("set-cookie") ?? "";
  return setCookie.split(";")[0] ?? "";
}

export const adminHeaders = { Authorization: `Bearer ${ADMIN_TOKEN}` };

export function sign(body: string, secret = WA_SECRET): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

export function whatsappPayload(
  messages: { id: string; from?: string; type?: string; text?: string }[],
  phoneNumberId = WA_PHONE_ID,
) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: phoneNumberId },
              messages: messages.map((m) => ({
                id: m.id,
                from: m.from ?? "34600111222",
                type: m.type ?? "text",
                ...(m.text === undefined ? {} : { text: { body: m.text } }),
              })),
            },
          },
        ],
      },
    ],
  };
}

export async function postWebhook(h: Harness, payload: unknown, headers: Record<string, string> = {}) {
  const body = JSON.stringify(payload);
  const res = await h.request("/webhooks/whatsapp", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Hub-Signature-256": sign(body), ...headers },
    body,
  });
  await h.ctx.flush();
  return res;
}
