import { resolve } from "node:path";

const REQUIRED = ["VERCEL_TOKEN", "VERCEL_ORG_ID", "VERCEL_PROJECT_ID", "FIREBASE_SERVICE_ACCOUNT_PATH", "CORS_ORIGINS"];

const env = (name: string) => process.env[name]?.trim() ?? "";

const missing = REQUIRED.filter((name) => !env(name));
if (missing.length) {
  console.error(`Missing in .env: ${missing.join(", ")} (see .env.example)`);
  process.exit(1);
}

const credentials = Bun.file(resolve(process.cwd(), env("FIREBASE_SERVICE_ACCOUNT_PATH")));
if (!(await credentials.exists())) {
  console.error(`Credentials file not found: ${credentials.name}`);
  process.exit(1);
}

const appEnv = {
  FIREBASE_SERVICE_ACCOUNT_BASE64: Buffer.from(await credentials.arrayBuffer()).toString("base64"),
  CORS_ORIGINS: env("CORS_ORIGINS"),
  LOG_LEVEL: env("LOG_LEVEL"),
};
const envArgs = Object.entries(appEnv)
  .filter(([, value]) => value)
  .flatMap(([name, value]) => ["--env", `${name}=${value}`]);

// VERCEL_TOKEN, VERCEL_ORG_ID and VERCEL_PROJECT_ID reach the CLI through the inherited environment.
const vercel = Bun.spawn([process.execPath, "x", "vercel", "deploy", "--prod", ...envArgs], {
  stdio: ["inherit", "inherit", "inherit"],
});
process.exit(await vercel.exited);
