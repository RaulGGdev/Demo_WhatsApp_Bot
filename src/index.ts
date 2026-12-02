import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppContext, AppEnv, Services } from "./config.js";
import { WorkersAiEngine } from "./engine/workersAi.js";
import { logError } from "./log.js";
import { createRepo } from "./repo/index.js";
import { adminRoutes } from "./routes/admin.js";
import { chatRoutes } from "./routes/chat.js";
import { whatsappRoutes } from "./routes/whatsapp.js";
import { apiSecurityHeaders } from "./security.js";

export type ServicesFactory = (env: AppEnv) => Services;

const productionServices: ServicesFactory = (env) => ({
  repo: createRepo(env.DB),
  engine: new WorkersAiEngine(env.AI, env.AI_MODEL),
  fetchFn: fetch,
});

/** The factory is a parameter so tests can inject a fake AI, database and fetch. */
export function createApp(services: ServicesFactory = productionServices) {
  const app = new Hono<AppContext>();

  app.use(async (c, next) => {
    c.set("services", services(c.env));
    await next();
  });
  app.use(apiSecurityHeaders);

  app.route("/api/chat", chatRoutes());
  app.route("/api/admin", adminRoutes());
  app.route("/webhooks/whatsapp", whatsappRoutes());

  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((err, c) => {
    // Deliberate HTTP errors such as 413 from the body limit keep their status.
    if (err instanceof HTTPException) return c.json({ error: "request_rejected" }, err.status);
    logError("unhandled_error", err);
    return c.json({ error: "internal_error" }, 500);
  });
  return app;
}

export default createApp();
