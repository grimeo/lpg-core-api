import { Hono } from "hono";
import { cors } from "hono/cors";
import type { User } from "./auth";
import { devices } from "./handlers/devices";
import { users } from "./handlers/users";
import { errorFields, logger } from "./logger";

const corsOrigins = (process.env.CORS_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const app = new Hono<{ Variables: { user?: User } }>();

app.use("*", async (c, next) => {
  const start = performance.now();
  await next();
  const status = c.res.status;
  const level = status >= 500 ? "error" : status >= 400 ? "warn" : "info";
  const uid = c.get("user")?.uid;
  logger.log(level, "request", {
    method: c.req.method,
    path: c.req.path,
    status,
    ms: Math.round(performance.now() - start),
    ...(uid && { uid }),
  });
});
app.use("*", cors({ origin: corsOrigins }));
app.route("/users", users);
app.route("/devices", devices);

app.notFound((c) => c.json({ error: "not found" }, 404));
app.onError((error, c) => {
  logger.error("unhandled error", { method: c.req.method, path: c.req.path, ...errorFields(error) });
  return c.json({ error: "internal error" }, 500);
});

export default app;
