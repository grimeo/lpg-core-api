# lpg-core-api

REST API for Smart LPG: creates the user on sign-up and lets them claim a device. Bun · Hono · `firebase-admin`; deploys to Vercel.

## Setup

```bash
bun install
```

`.env` (Bun loads it automatically):

```env
FIREBASE_SERVICE_ACCOUNT_PATH=credentials/<service-account>.json   # same as lpg-worker
# or FIREBASE_SERVICE_ACCOUNT_BASE64=<base64 of the JSON>   (takes priority; use this on Vercel)
CORS_ORIGINS=http://localhost:5173                              # comma-separated
PORT=4000
LOG_LEVEL=info                                                  # optional
```

Logs: one JSON line per request (and per crash, with its stack) when `NODE_ENV=production`, which Vercel sets; read them in Vercel → Logs. Locally they print as readable lines.

## Endpoints

Every route needs `Authorization: Bearer <Firebase ID token>`. Errors are `{ "error": "<message>" }`.

| Route | When | Response |
|---|---|---|
| `POST /users` | once, on sign-up | `201 { uid, email, deviceId: null }` · `409` user already exists |
| `GET /users` | read the user | `200 { uid, email, deviceId }` · `404` user not found |
| `POST /devices/:deviceId/claim` | after sign-up | `200 { uid, deviceId }` · `400` invalid deviceId · `403` user not registered · `404` device not found |

Every route can also answer `401` (bad or missing token).

- No request bodies: the uid comes from the token, the device from the path
- Claim adds the uid to `devices/{id}.ownerUids` and sets `users/{uid}.deviceId`, in one transaction. Anyone can claim; claiming again is a no-op
- `deviceId`: letters, digits, `-`, `_`, up to 64

## Try it in Postman

Run `bun run dev` first. Requests 2–4 have **no body**: the API reads who you are from the token and the device from the URL. Each needs Authorization → Bearer Token → the `idToken` from step 1.

**1. Get a token** (email/password accounts only)

`POST https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=<VITE_FIREBASE_API_KEY>`

Body → raw → JSON:
```json
{ "email": "you@test.com", "password": "secret123", "returnSecureToken": true }
```
→ `200 { "idToken": "eyJ…", "localId": "<uid>", "expiresIn": "3600", … }`. Copy `idToken`; it lasts 1 hour.

**2. Sign up the user:** `POST http://localhost:4000/users`
```text
201 { "uid": "<uid>", "email": "you@test.com", "deviceId": null }
409 { "error": "user already exists" }        second call
```

**3. Claim the device:** `POST http://localhost:4000/devices/trigger-device-001/claim`
```text
200 { "uid": "<uid>", "deviceId": "trigger-device-001" }
403 { "error": "user not registered" }        step 2 skipped
404 { "error": "device not found" }           wrong id
```

**4. Check:** `GET http://localhost:4000/users`
```text
200 { "uid": "<uid>", "email": "you@test.com", "deviceId": "trigger-device-001" }
```

No token, or an expired one → `401 { "error": "unauthorized" }`.

## Scripts

| Command | Does |
|---|---|
| `bun run dev` / `bun start` | run the API on `PORT` |
| `bun test` | route tests, Firebase faked |
| `bun run typecheck` | type check |
