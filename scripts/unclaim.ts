import { FieldValue } from "firebase-admin/firestore";
import { db } from "../src/config/firebase";

const [uid, deviceId] = process.argv.slice(2);
if (!uid || !deviceId) {
  console.error("Usage: bun run unclaim <uid> <deviceId>");
  process.exit(1);
}

const deviceRef = db.collection("devices").doc(deviceId);
const userRef = db.collection("users").doc(uid);

const failure = await db.runTransaction(async (transaction) => {
  const [user, device] = await Promise.all([transaction.get(userRef), transaction.get(deviceRef)]);
  if (!device.exists) return "device not found";
  if (!user.exists) return "user not found";

  transaction.update(deviceRef, { ownerUids: FieldValue.arrayRemove(uid) });
  if (user.get("deviceId") === deviceId) transaction.update(userRef, { deviceId: FieldValue.delete() });
  return null;
});
if (failure) {
  console.error(failure);
  process.exit(1);
}
console.log(`${uid} no longer owns ${deviceId}`);
