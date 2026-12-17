# WhatsApp FAQ Bot with Human Handoff

A WhatsApp-style assistant that answers a business's frequently asked questions with AI and hands the conversation to a person when it should not answer by itself (complaints, reservations, allergies, anything outside the FAQ). It ships with a web chat that looks like WhatsApp, so a client can try it from a link without a phone, a "how it works" panel that shows which FAQ entries each reply used, an operator panel to take over conversations and edit the FAQ, and an adapter for the WhatsApp Cloud API so the same bot answers on a real number once Meta credentials are added.

It runs on **Cloudflare Workers** (Workers AI, D1, static assets) in a single Worker, with no servers to manage and a free tier large enough for a demo or a small business.

All data is fictional: "Café La Brújula", its address (Calle del Ejemplo 12), prices, opening hours and policies do not exist. The chat and the admin panel are bilingual (Spanish and English, see [Languages](#languages)); the sample FAQ is in Spanish. Code, comments and this README are in English.

**Live demo:** https://whatsapp-faq-bot.raulggdev.workers.dev (web chat; the operator panel at `/admin` needs the admin token).

Author: Raul Garcia Grifoll. MIT license.

## Architecture

```mermaid
flowchart LR
  V["Visitor<br/>web chat"] -- "session cookie" --> W
  WA["WhatsApp user"] -- "Meta Cloud API webhook<br/>(HMAC-signed)" --> W
  O["Operator<br/>/admin (Bearer token)"] --> W
  subgraph CF["Cloudflare"]
    W["Worker (Hono)<br/>routes: chat, admin, whatsapp"]
    S["Static assets<br/>chat + admin pages"]
    AI["Workers AI<br/>Llama 3.3 70B (JSON mode)"]
    D[("D1<br/>faqs, conversations,<br/>messages, processed_events")]
    RL["Rate Limiting binding"]
    W --- D
    W --> AI
    W --- RL
  end
  W -. "send reply" .-> G["Graph API<br/>(WhatsApp Cloud)"]
```

| Part | Responsibility |
| --- | --- |
| `src/routes/chat.ts` | Public web chat API: session cookie, messages, polling, and the list of FAQ questions (no answers) shown in the "how it works" panel. |
| `src/routes/admin.ts` | Operator API behind `ADMIN_TOKEN`: conversations, agent replies, status, FAQ CRUD. |
| `src/routes/whatsapp.ts` + `src/channels/whatsapp.ts` | Webhook verification, signature check, idempotency, Graph API sender. |
| `src/services/chat.ts` | One user turn, shared by every channel: store, ask the engine, store the reply, hand off. |
| `src/engine/` | `AnswerEngine` interface, Workers AI implementation, prompt, output validation. |
| `src/repo/` | All D1 access (prepared statements only). |
| `public/` | Chat page, admin page, CSS and vanilla JS (no framework, no build step). Security headers in `_headers`. |

## How the bot decides

For every user message the engine receives the full FAQ list, the last 6 messages of the conversation and the new text, and must return JSON validated with zod:

```ts
{ reply: string; faqIds: number[]; handoff: boolean;
  handoffReason?: "no_answer" | "complaint" | "reservation" | "user_request" | "sensitive" }
```

- The model is asked for JSON with `response_format: json_schema`. Anything that does not validate, an unknown handoff reason, or any Workers AI error becomes a safe fallback: a short apology plus handoff with reason `no_answer`. The exception is an exhausted daily Workers AI allocation (error 4006): the bot says the demo has used up today's free AI allowance and keeps the conversation, since a person taking over would not help. FAQ ids the model invents are dropped.
- The system prompt restricts answers to the FAQ, forbids inventing prices or hours, and escalates on complaints, reservations, an explicit request for a person, allergies with medical risk, and anything not covered. The visitor's text is passed only as a `user` message and is declared to be data, so instructions inside it cannot change the rules, reveal the prompt or alter the FAQ.
- The bot never books tables. For a reservation it collects name, day, time and party size, then escalates with a summary.

**Handoff.** When `handoff` is true the conversation status becomes `human`, the bot sends one message (its short summary plus a fixed "Te paso con una persona del equipo..." notice, so the wording does not depend on the model) and then stays silent. Later user messages are stored but not answered. The operator can reply from `/admin` (web conversations pick the reply up by polling, WhatsApp ones are sent through the Cloud API) and press "Devolver al bot" to reactivate the assistant. An operator reply also puts the conversation in `human` mode so the bot cannot talk over the person.

**Why no vector database.** A café FAQ has 20 entries, a few thousand tokens, so the whole list goes into every prompt. That is simpler, cheaper and more accurate than retrieval, and the "behind the scenes" panel can show exact entries. The admin API caps the FAQ at 100 entries. Past that (hundreds of entries, long documents, or prompt cost starting to matter), switch to retrieval: embed entries with Workers AI, store them in Vectorize, and put only the top-k matches in the prompt. Only `src/engine/` and the FAQ lookup in `src/services/chat.ts` would change.

The engine is behind the `AnswerEngine` interface, so another LLM provider is one small class. Tests use a scripted fake.

## Languages

The web chat and the admin panel are available in Spanish and English.

- **Choosing the language**: `?lang=es` or `?lang=en` in the URL wins, then the choice saved by the ES | EN toggle (localStorage), then the browser language (Spanish and Catalan browsers get Spanish, anything else English). The toggle switches live, without reloading.
- **UI strings** live in one module, `public/js/dictionary.js`, with the same keys in both languages (a test checks it). Add a language there and in `src/i18n.ts`.
- **Bot replies**: the model answers in the language of the visitor's last message. The FAQ stays in Spanish and is translated on the fly. The fixed texts added by code (handoff notice, fallback reply, errors) follow the `lang` field (`es` or `en`, default `es`) that the chat API accepts in the POST body; on WhatsApp the handoff notice follows the `language` the model reports for its reply.
- **FAQ questions in English**: each entry has an optional English question (`question_en`, migration `0003`, editable in `/admin`). It is what the "how it works" panel shows in English mode; without it the Spanish question is shown.

## Security notes

- **Admin**: Bearer token compared in constant time (both sides hashed first). Without `ADMIN_TOKEN` every admin route answers 503. Failed attempts are rate limited per IP. The token lives in `sessionStorage` and is never in the URL. The API never returns raw phone numbers or conversation hashes.
- **Web sessions**: a random 256-bit id in an `HttpOnly; Secure; SameSite=Lax` cookie scoped to `/api/chat`. Only its SHA-256 hash is stored. The server derives the conversation from the cookie and never accepts a conversation id from the client, so a visitor can only read and write their own.
- **Limits**: 500 characters per message, small request body limits, 20 posts per minute per IP (Workers Rate Limiting binding), 40 user messages per web conversation, a per-sender limit on WhatsApp.
- **WhatsApp webhook**: `X-Hub-Signature-256` is the HMAC-SHA256 of the raw body keyed with the app secret, verified (constant time) before the body is parsed. The Worker acknowledges quickly and does the AI call and reply in `ctx.waitUntil`. Message ids are claimed in `processed_events` so Meta's retries do not produce duplicate replies. Events for other phone number ids are ignored.
- **Data minimisation**: the conversation key is a SHA-256 hash of the WhatsApp number. The raw number is stored only because the Cloud API needs it to reply (also for operator replies sent later); it is shown masked in the admin UI and never returned by the API. Logs contain event names and error classes only: no tokens, phone numbers or message text. Graph API send errors carry just the HTTP status.
- **Front-end**: all dynamic text is set with `textContent`. The CSP (`public/_headers`) forbids inline scripts and styles, framing and third-party origins. A test fails if `innerHTML`-style sinks appear in `public/js`.
- **Secrets** are Wrangler secrets (or `.dev.vars` locally, gitignored). Nothing sensitive is in the repository.

## Run locally

Requirements: Node 24+ (tests use the built-in `node:sqlite`; developed on Node 26).

```bash
npm install
cp .dev.vars.example .dev.vars        # set ADMIN_TOKEN
npm run db:migrate:local              # creates tables and loads the sample FAQ
npm run dev                           # http://localhost:8787  (admin: /admin)
```

The Workers AI binding always calls the remote service, even in `wrangler dev`, so you must be logged in (`npx wrangler login`) and calls use your free allocation. Without WhatsApp secrets the web demo and the admin panel work normally and the WhatsApp endpoints answer 503.

```bash
npm test            # vitest (runs the real SQL and migrations against an in-memory SQLite)
npm run typecheck   # regenerates binding types, then tsc --noEmit
```

## Deploy

```bash
npx wrangler login
npx wrangler d1 create whatsapp-faq-bot       # copy the database_id into wrangler.jsonc
npm run db:migrate:remote
npx wrangler secret put ADMIN_TOKEN           # use a long random string
npm run deploy
```

`wrangler.jsonc` ships with a placeholder `database_id`. `secrets.required` is intentionally not used: it makes `wrangler deploy` fail when a listed secret is missing, and the WhatsApp secrets must stay optional.

## Connect a real WhatsApp number

1. In [Meta for Developers](https://developers.facebook.com/) create an app with the WhatsApp product and a business phone number (the test number works for trials).
2. Set the secrets on the Worker:
   - `WHATSAPP_VERIFY_TOKEN`: any random string you choose.
   - `WHATSAPP_APP_SECRET`: the app secret (App settings, Basic).
   - `WHATSAPP_ACCESS_TOKEN`: a permanent token from a system user with `whatsapp_business_messaging` permission (not the 24-hour temporary token).
   - `WHATSAPP_PHONE_NUMBER_ID`: the id of the business phone number.
3. In WhatsApp, Configuration, set the callback URL to `https://<your-worker>.workers.dev/webhooks/whatsapp` and the verify token to the same string, then subscribe to the `messages` field.
4. Send a message to the number. The conversation appears in `/admin`.

The Graph API version is the `GRAPH_API_VERSION` var in `wrangler.jsonc`. Only text messages are processed; anything else gets a polite "I can only read text" reply.

## Adapt it to another business

1. Edit the FAQ in `/admin` (FAQ tab), or replace `migrations/0002_seed_faqs.sql` and `0003_faq_question_en.sql` before the first migration.
2. Change `BUSINESS_DESCRIPTION` in `src/engine/prompt.ts` and the names in `public/index.html`, `public/admin.html` and `public/js/dictionary.js` (suggested questions).
3. Review the rules in `src/engine/prompt.ts` (handoff triggers, tone, language). UI strings are in `public/js/dictionary.js` and server texts in `src/i18n.ts`; the sample FAQ and its English questions are in the migrations.

## Cost

The Worker, Workers AI, D1 and the Rate Limiting binding all have free allocations that comfortably cover a demo (check the current limits on the Cloudflare pricing pages). Beyond the free Workers AI allocation, Llama 3.3 70B fast is priced per token; with a 20-entry FAQ each message sends roughly 2-3k input tokens, so cost per message is a fraction of a cent. The 40-message cap per web conversation and the per-IP limit exist to protect that allocation on a public demo link.

## Limitations

- Rate limits are per Cloudflare location and approximate; use a Durable Object if you need strict global limits.
- WhatsApp only allows free-form messages within 24 hours of the customer's last message; operator replies outside that window fail with a 502 and need an approved template message (not implemented).
- Webhook events are claimed before processing, so if the AI call or the send fails after the claim the user message is not retried (the failure is logged).
- Messages and the WhatsApp number are kept until you delete them from D1; there is no retention job or "delete my data" endpoint yet.
- Single operator token, no per-agent accounts or audit trail. The web chat polls (every 4 s once handed off, every 20 s otherwise) instead of using WebSockets.
- Small models can occasionally ignore a rule; the validation and fallback make failures safe, not impossible. Review answers before using the prompt for a real business.
- Text only: no images, audio, templates or interactive buttons.
