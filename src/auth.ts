import type { MiddlewareHandler } from "hono";
import { auth } from "./config/firebase";

export type User = { uid: string; email: string | null };
export type AuthEnv = { Variables: { user: User } };

const BEARER = "Bearer ";

export const requireUser: MiddlewareHandler<AuthEnv> = async (c, next) => {
  const header = c.req.header("Authorization") ?? "";
  const token = header.startsWith(BEARER) ? header.slice(BEARER.length).trim() : "";
  if (!token) return c.json({ error: "unauthorized" }, 401);

  try {
    const decoded = await auth.verifyIdToken(token);
    c.set("user", { uid: decoded.uid, email: decoded.email ?? null });
  } catch {
    return c.json({ error: "unauthorized" }, 401);
  }
  await next();
};
