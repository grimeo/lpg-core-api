# lpg-core-api

REST API for Smart LPG: creates the user on sign-up and lets them claim a device. Bun · Hono · `firebase-admin`; deploys to Vercel.

## Setup

```bash
bun install
```

One `.env` for local runs and deploys (Bun loads it automatically):

```env
FIREBASE_SERVICE_ACCOUNT_PATH=credentials/<service-account>.json   # same as lpg-worker; deploy sends it as base64
# or FIREBASE_SERVICE_ACCOUNT_BASE64=<base64 of the JSON>   (takes priority locally)
CORS_ORIGINS=http://localhost:5173                              # comma-separated; add the dashboard URL once deployed
PORT=4000
LOG_LEVEL=info                                                  # optional
VERCEL_TOKEN=
VERCEL_ORG_ID=
VERCEL_PROJECT_ID=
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

Set a collection variable `baseUrl`:
- local: `http://localhost:4000` (run `bun run dev` first)
- live: the `Aliased` URL that `bun run deploy` prints (kept out of this repo)

Both use the same Firestore, so these requests create real data.

**1. Get a token** (email/password accounts only)

`POST https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=<VITE_FIREBASE_API_KEY>` (the key is in `lpg-frontend/.env`)

Body → raw → JSON:
```json
{
  "email": "you@test.com",
  "password": "secret123",
  "returnSecureToken": true
}
```
Response `200` (copy `idToken`; it lasts 1 hour):
```json
{
  "idToken": "eyJ…",
  "email": "you@test.com",
  "localId": "<uid>",
  "expiresIn": "3600"
}
```

Requests 2–4: Authorization → Bearer Token → the `idToken`. **Body: none**: the API reads who you are from the token and the device from the URL.

**2. Sign up the user:** `POST {{baseUrl}}/users`

Response `201`:
```json
{
  "uid": "<uid>",
  "email": "you@test.com",
  "deviceId": null
}
```
`409 { "error": "user already exists" }` on a second call.

**3. Claim the device:** `POST {{baseUrl}}/devices/trigger-device-001/claim`

Response `200`:
```json
{
  "uid": "<uid>",
  "deviceId": "trigger-device-001"
}
```
`400 { "error": "invalid deviceId" }` (e.g. a `.` in the id) · `403 { "error": "user not registered" }` (step 2 skipped) · `404 { "error": "device not found" }`

**4. Read the user:** `GET {{baseUrl}}/users`

Response `200`:
```json
{
  "uid": "<uid>",
  "email": "you@test.com",
  "deviceId": "trigger-device-001"
}
```
`404 { "error": "user not found" }` (step 2 skipped)

**Any request:** no token, or an expired one → `401 { "error": "unauthorized" }`.

## Scripts

| Command | Does |
|---|---|
| `bun run dev` / `bun start` | run the API on `PORT` |
| `bun run deploy` | deploy to Vercel with the `.env` values |
| `bun test` | route tests, Firebase faked |
| `bun run typecheck` | type check |
| `bun run unclaim <uid> <deviceId>` | remove one user's ownership of a device (`devices.ownerUids`, `users.deviceId`); the device and its data stay |
