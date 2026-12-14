import { beforeEach, expect, mock, test } from "bun:test";
import { FieldValue } from "firebase-admin/firestore";
import { PassThrough } from "node:stream";
import winston from "winston";
import { logger } from "./logger";

const lines: Record<string, unknown>[] = [];
const logStream = new PassThrough();
logStream.on("data", (chunk) => {
  for (const line of chunk.toString().split("\n").filter(Boolean)) lines.push(JSON.parse(line));
});
logger.add(new winston.transports.Stream({ stream: logStream, format: winston.format.json() }));
const logged = (message: string) => lines.filter((line) => line.message === message);

type Data = Record<string, unknown>;
type Write = { op: "create" | "set" | "update"; path: string; data: Data; options?: unknown };
type Ref = ReturnType<typeof ref>;

const docs = new Map<string, Data>();
const writes: Write[] = [];
let firestoreDown = false;

const tokens: Record<string, { uid: string; email?: string }> = {
  good: { uid: "u1", email: "u1@test.dev" },
  "no-email": { uid: "u2" },
};
const verifyIdToken = mock(async (token: string) => {
  const decoded = tokens[token];
  if (!decoded) throw new Error("bad token");
  return decoded;
});

function ref(path: string) {
  return {
    path,
    async get() {
      if (firestoreDown) throw new Error("firestore down");
      const data = docs.get(path);
      return { exists: data !== undefined, get: (field: string) => data?.[field] };
    },
    async create(data: Data) {
      if (firestoreDown) throw new Error("firestore down");
      if (docs.has(path)) throw Object.assign(new Error("already exists"), { code: 6 });
      writes.push({ op: "create", path, data });
    },
  };
}

const fakeDb = {
  collection: (name: string) => ({ doc: (id: string) => ref(`${name}/${id}`) }),
  runTransaction: <T>(run: (transaction: unknown) => Promise<T>) =>
    run({
      get: (target: Ref) => target.get(),
      update: (target: Ref, data: Data) => writes.push({ op: "update", path: target.path, data }),
    }),
};

process.env.CORS_ORIGINS = "http://localhost:5173";
mock.module("./config/firebase", () => ({ auth: { verifyIdToken }, db: fakeDb }));
const { default: app } = await import("./index");

beforeEach(() => {
  docs.clear();
  writes.length = 0;
  firestoreDown = false;
  verifyIdToken.mockClear();
  lines.length = 0;
});

function call(method: string, path: string, authorization: string | null = "Bearer good") {
  const headers: Record<string, string> = authorization ? { Authorization: authorization } : {};
  return app.request(path, { method, headers });
}

const claim = (deviceId: string) => call("POST", `/devices/${deviceId}/claim`);

const rename = (deviceId: string, body: unknown) =>
  app.request(`/devices/${deviceId}`, {
    method: "PATCH",
    headers: { Authorization: "Bearer good", "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

test("preflight from the dashboard passes without a token", async () => {
  const res = await app.request("/users", {
    method: "OPTIONS",
    headers: {
      Origin: "http://localhost:5173",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization",
    },
  });
  expect(res.status).toBe(204);
  expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
});

test.each([null, "Basic abc", "Bearer ", "Bearer bad"])("Authorization %p → 401", async (authorization) => {
  const res = await call("POST", "/users", authorization);
  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({ error: "unauthorized" });
});

test.each(["Basic abc", "Bearer "])("%p never reaches Firebase", async (authorization) => {
  await call("POST", "/users", authorization);
  expect(verifyIdToken).not.toHaveBeenCalled();
});

test("claim needs a token", async () => {
  expect((await call("POST", "/devices/trigger-device-001/claim", null)).status).toBe(401);
});

test("unknown route → 404 json", async () => {
  const res = await app.request("/nope");
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: "not found" });
});

test("sign-up creates users/{uid} with email and createdAt → 201", async () => {
  const res = await call("POST", "/users");
  expect(res.status).toBe(201);
  expect(await res.json()).toEqual({ uid: "u1", email: "u1@test.dev", deviceId: null });
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ op: "create", path: "users/u1", data: { email: "u1@test.dev" } });
  expect((writes[0]!.data.createdAt as FieldValue).isEqual(FieldValue.serverTimestamp())).toBe(true);
});

test("sign-up for an existing user → 409, nothing written", async () => {
  docs.set("users/u1", { email: "u1@test.dev", deviceId: "trigger-device-001" });
  const res = await call("POST", "/users");
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: "user already exists" });
  expect(writes).toHaveLength(0);
});

test("a token without email signs up with email null", async () => {
  expect(await (await call("POST", "/users", "Bearer no-email")).json()).toEqual({ uid: "u2", email: null, deviceId: null });
});

test("a Firestore failure → 500 json", async () => {
  firestoreDown = true;
  const res = await call("POST", "/users");
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ error: "internal error" });
});

test("GET /users returns the stored user", async () => {
  docs.set("users/u1", { email: "u1@test.dev", deviceId: "trigger-device-001" });
  const res = await call("GET", "/users");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ uid: "u1", email: "u1@test.dev", deviceId: "trigger-device-001" });
});

test("GET /users before sign-up → 404", async () => {
  const res = await call("GET", "/users");
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: "user not found" });
});

test("claim adds the uid to ownerUids and sets users/{uid}.deviceId", async () => {
  docs.set("users/u1", { email: "u1@test.dev" });
  docs.set("devices/trigger-device-001", { name: "Trigger Device 001" });
  const res = await claim("trigger-device-001");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ uid: "u1", deviceId: "trigger-device-001" });
  const [device, user] = writes;
  expect(device).toMatchObject({ op: "update", path: "devices/trigger-device-001" });
  expect((device!.data.ownerUids as FieldValue).isEqual(FieldValue.arrayUnion("u1"))).toBe(true);
  expect(user).toEqual({ op: "update", path: "users/u1", data: { deviceId: "trigger-device-001" } });
});

test("claim of an unknown device → 404, nothing written", async () => {
  docs.set("users/u1", { email: "u1@test.dev" });
  const res = await claim("missing-device");
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: "device not found" });
  expect(writes).toHaveLength(0);
});

test("claim before sign-up → 403, nothing written", async () => {
  docs.set("devices/trigger-device-001", { name: "Trigger Device 001" });
  const res = await claim("trigger-device-001");
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ error: "user not registered" });
  expect(writes).toHaveLength(0);
});

test.each(["a%2Fb", "bad%20id", "x".repeat(65)])("claim of deviceId %s → 400", async (deviceId) => {
  const res = await claim(deviceId);
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "invalid deviceId" });
  expect(writes).toHaveLength(0);
});

test("preflight for a PATCH from the dashboard passes", async () => {
  const res = await app.request("/devices/cu-001", {
    method: "OPTIONS",
    headers: {
      Origin: "http://localhost:5173",
      "Access-Control-Request-Method": "PATCH",
      "Access-Control-Request-Headers": "authorization,content-type",
    },
  });
  expect(res.status).toBe(204);
  expect(res.headers.get("access-control-allow-methods")).toContain("PATCH");
});

test("rename by an owner sets the trimmed name", async () => {
  docs.set("devices/cu-001", { ownerUids: ["u1"] });
  const res = await rename("cu-001", { name: "  Kitchen  " });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ deviceId: "cu-001", name: "Kitchen" });
  expect(writes).toEqual([{ op: "update", path: "devices/cu-001", data: { name: "Kitchen" } }]);
});

test("rename by someone else → 403, nothing written", async () => {
  docs.set("devices/cu-001", { ownerUids: ["u9"] });
  const res = await rename("cu-001", { name: "Kitchen" });
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ error: "not an owner" });
  expect(writes).toHaveLength(0);
});

test("rename of an unknown device → 404", async () => {
  const res = await rename("missing-device", { name: "Kitchen" });
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: "device not found" });
});

test.each([{ name: "   " }, { name: "x".repeat(33) }, { name: 5 }, {}, "not json"])("rename with %p → 400", async (body) => {
  docs.set("devices/cu-001", { ownerUids: ["u1"] });
  const res = await rename("cu-001", body);
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "invalid name" });
  expect(writes).toHaveLength(0);
});

test("a request logs method, path, status, ms, uid and service", async () => {
  await call("POST", "/users");
  const [line] = logged("request");
  expect(line).toMatchObject({ level: "info", service: "lpg-core-api", method: "POST", path: "/users", status: 201, uid: "u1" });
  expect(typeof line!.ms).toBe("number");
  expect(typeof line!.timestamp).toBe("string");
});

test("401 logs at warn without uid or token", async () => {
  await call("POST", "/users", "Bearer bad");
  expect(logged("request")[0]).toMatchObject({ level: "warn", status: 401 });
  expect(logged("request")[0]).not.toHaveProperty("uid");
  expect(JSON.stringify(lines)).not.toContain("Bearer");
});

test("a signed-in request never logs the email", async () => {
  await call("POST", "/users");
  expect(JSON.stringify(lines)).not.toContain("u1@test.dev");
});

test("a signed-in 400 logs at warn with uid", async () => {
  await claim("bad%20id");
  expect(logged("request")[0]).toMatchObject({ level: "warn", status: 400, uid: "u1" });
});

test("a crash logs the error with its stack and the request at error", async () => {
  firestoreDown = true;
  await call("POST", "/users");
  expect(logged("unhandled error")[0]).toMatchObject({ level: "error", method: "POST", path: "/users", error: "firestore down" });
  expect(logged("unhandled error")[0]!.stack).toContain("firestore down");
  expect(logged("request")[0]).toMatchObject({ level: "error", status: 500 });
});

test("a preflight logs at info without uid", async () => {
  await app.request("/users", {
    method: "OPTIONS",
    headers: { Origin: "http://localhost:5173", "Access-Control-Request-Method": "POST" },
  });
  expect(logged("request")[0]).toMatchObject({ level: "info", method: "OPTIONS", status: 204 });
  expect(logged("request")[0]).not.toHaveProperty("uid");
});
