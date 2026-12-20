import { z } from "zod";

/**
 * Environment variables, validated at startup: the API refuses to start with a missing or invalid
 * value. Add every new variable here AND in .env.example. Import `env` instead of reading process.env.
 */
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().default(3001),
  // The API's own database role, app_runtime: it reads and writes rows, nothing else (src/migrate.ts
  // creates it). The owner's URL (DATABASE_ADMIN_URL) is only for the migrations.
  DATABASE_URL: z.url(),
  // Public URL of this API (Better Auth builds its links and cookies from it). Required in production.
  API_URL: z.url().default("http://localhost:3001"),
  // Origin of the web app: the only browser origin allowed to call the API with cookies.
  // Required in production.
  APP_URL: z.url().default("http://localhost:3000"),
  // Parent domain shared by the app and the API (e.g. suntzurc.com) so the session cookie set by
  // api.suntzurc.com is also sent to www.suntzurc.com. Required in production; unset locally.
  COOKIE_DOMAIN: z.string().optional(),
  // At least 32 random characters: `openssl rand -base64 32`.
  BETTER_AUTH_SECRET: z.string().min(32),
  // Events engine: where the raw pages and feeds it reads are kept: a folder (local runs) or an
  // S3 bucket once deployed ("s3://<bucket>").
  ENGINE_SNAPSHOT_DIR: z.string().default(".snapshots"),
  // Email: "log" prints each message to the console (local), "ses" sends it with Amazon SES,
  // "file" writes each one as JSON into MAIL_DIR (the end-to-end tests read them; never in production).
  MAIL_TRANSPORT: z.enum(["log", "ses", "file"]).default("log"),
  MAIL_DIR: z.string().default(".mail"),
  // The AWS project's region (SES, S3, Bedrock).
  AWS_REGION: z.string().default("us-east-2"),
  // Sign in with Google: set both to turn it on (Google Cloud console → OAuth client ID).
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  // Comma-separated emails of the crew: those accounts get the crew role at every sign-in.
  CREW_EMAILS: z
    .string()
    .default("")
    .transform((list) =>
      list
        .split(",")
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean),
    ),
  // Where the crew hears about new messages and "try it" requests nobody else can take.
  CREW_INBOX: z.string().optional(),
  // AI extraction of events from pasted text (Claude on Amazon Bedrock). Off when unset: pasted
  // text then reaches the crew as a message.
  BEDROCK_MODEL_ID: z.string().optional(),
  BEDROCK_FALLBACK_MODEL_ID: z.string().default("anthropic.claude-opus-4-8"),
  // Cloudflare Turnstile: public forms are checked when it's set (production), open when it isn't.
  TURNSTILE_SECRET_KEY: z.string().optional(),
  // Name of the sign-in cookie (`<prefix>.session_token`). Each stage has its own (infra/ sets it), so
  // staging and production, which share COOKIE_DOMAIN, never read or overwrite each other's session.
  // The app reads the same value to find the cookie.
  AUTH_COOKIE_PREFIX: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .default("better-auth"),
  // The only address the API may send email from (Amazon SES), never the bare domain. Set by infra/ in
  // each stage: no-reply@notifications.<domain> in production, no-reply@<stage>.notifications.<domain>
  // in the others. Unset locally and in the tests: nothing is sent.
  EMAIL_SENDER: z.email().optional(),
});

export const env = schema
  .refine((value) => !(value.NODE_ENV === "production" && value.MAIL_TRANSPORT === "file"), {
    message: "MAIL_TRANSPORT=file is for tests only: production sends email with SES.",
    path: ["MAIL_TRANSPORT"],
  })
  .refine((value) => !(value.MAIL_TRANSPORT === "ses" && !value.EMAIL_SENDER), {
    message:
      "MAIL_TRANSPORT=ses sends from EMAIL_SENDER only (the stage's notifications address, set by infra/).",
    path: ["EMAIL_SENDER"],
  })
  .parse(process.env);
export type Env = typeof env;
