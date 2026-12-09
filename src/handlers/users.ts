import { FieldValue } from "firebase-admin/firestore";
import { Hono } from "hono";
import { requireUser, type AuthEnv } from "../auth";
import { db } from "../config/firebase";

const ALREADY_EXISTS = 6; // gRPC status code Firestore throws from create()

export const users = new Hono<AuthEnv>();

users.use(requireUser);

users.post("/", async (c) => {
  const { uid, email } = c.get("user");
  try {
    await db.collection("users").doc(uid).create({ email, createdAt: FieldValue.serverTimestamp() });
  } catch (error) {
    if ((error as { code?: unknown }).code === ALREADY_EXISTS) return c.json({ error: "user already exists" }, 409);
    throw error;
  }
  return c.json({ uid, email, deviceId: null }, 201);
});

users.get("/", async (c) => {
  const { uid } = c.get("user");
  const user = await db.collection("users").doc(uid).get();
  if (!user.exists) return c.json({ error: "user not found" }, 404);

  return c.json({ uid, email: user.get("email") ?? null, deviceId: user.get("deviceId") ?? null });
});
