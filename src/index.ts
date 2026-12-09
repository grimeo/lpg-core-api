import { Hono } from "hono";
import { cors } from "hono/cors";
import { devices } from "./handlers/devices";
import { users } from "./handlers/users";

const corsOrigins = (process.env.CORS_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const app = new Hono();

app.use("*", cors({ origin: corsOrigins }));
app.route("/users", users);
app.route("/devices", devices);

app.notFound((c) => c.json({ error: "not found" }, 404));
app.onError((error, c) => {
  console.error(error);
  return c.json({ error: "internal error" }, 500);
});

export default app;
