import "server-only";
import { z } from "zod";

/**
 * Server-side environment variables, validated at startup.
 * Add every new variable here AND in .env.example. Import `env` instead of reading process.env.
 * Never import this file from a Client Component ("server-only" makes that a build error).
 */
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  // URL the server uses to call apps/api (Server Components and Server Actions).
  // Required in production.
  API_URL: z.url().default("http://localhost:3001"),
  // Name of the sign-in cookie (`<prefix>.session_token`). Each stage has its own (infra/ sets it), so
  // staging and production, which share COOKIE_DOMAIN, never read or overwrite each other's session.
  // The API sets it with the same value.
  AUTH_COOKIE_PREFIX: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .default("better-auth"),
});

export const env = schema.parse(process.env);
