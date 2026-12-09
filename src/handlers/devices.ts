import { FieldValue } from "firebase-admin/firestore";
import { Hono } from "hono";
import { requireUser, type AuthEnv } from "../auth";
import { db } from "../config/firebase";

const DEVICE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const devices = new Hono<AuthEnv>();

devices.use(requireUser);

devices.post("/:deviceId/claim", async (c) => {
  const { uid } = c.get("user");
  const deviceId = c.req.param("deviceId");
  if (!DEVICE_ID.test(deviceId)) return c.json({ error: "invalid deviceId" }, 400);

  const deviceRef = db.collection("devices").doc(deviceId);
  const userRef = db.collection("users").doc(uid);

  const failure = await db.runTransaction(async (transaction) => {
    const [user, device] = await Promise.all([transaction.get(userRef), transaction.get(deviceRef)]);
    if (!user.exists) return { status: 403, error: "user not registered" } as const;
    if (!device.exists) return { status: 404, error: "device not found" } as const;

    transaction.update(deviceRef, { ownerUids: FieldValue.arrayUnion(uid) });
    transaction.update(userRef, { deviceId });
    return null;
  });
  if (failure) return c.json({ error: failure.error }, failure.status);

  return c.json({ uid, deviceId });
});
