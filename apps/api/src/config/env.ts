/**
 * Configuration from the environment, checked once at start-up (ARCHITECTURE
 * §4 config/). A bad or missing value stops the process with a clear message
 * instead of failing later on the first request.
 */
import { z } from 'zod';

const list = z.string().transform((s) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean),
);

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** One codebase, two processes: the HTTP API or the background worker. */
  APP_ROLE: z.enum(['api', 'worker']).default('api'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Web origins allowed to call the API with credentials (the Vite dev server by default). */
  CORS_ORIGINS: list.default(['http://localhost:5173']),
  /** MySQL (Prisma), mysql://user:password@host:3306/dms; required from milestone 3.1. */
  DATABASE_URL: z.string().optional(),
  /** An empty database Prisma uses to check migrations (prisma migrate dev only). */
  SHADOW_DATABASE_URL: z.string().optional(),
  /** AES-256-GCM key for bank account numbers (ADR-11): 32 bytes, base64. */
  DATA_ENCRYPTION_KEY: z.string().optional(),
  /** Where uploaded files are kept (local disk until object storage is set up). */
  FILES_DIR: z.string().default('storage'),
  /** The public address of /api/v1/files, used in photo URLs. */
  FILES_PUBLIC_URL: z.string().optional(),
  /** Ed25519 private key for access tokens (PKCS#8 PEM, base64-encoded), ARCHITECTURE §6. */
  JWT_PRIVATE_KEY: z.string().optional(),
  /** Key id in each token's header, so keys can be rotated. */
  JWT_KEY_ID: z.string().default('dev-1'),
  /** Development and tests only: every OTP is this code. Refused in production. */
  OTP_FIXED_CODE: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
  /** How OTPs are sent: printed in the log (development) until the SMS provider is chosen (Q-18). */
  SMS_PROVIDER: z.enum(['console']).default('console'),
  /** Phones (milestone 3.8): 'console' only logs; 'expo' sends through Expo's push service. */
  PUSH_PROVIDER: z.enum(['console', 'expo']).default('console'),
  /** Optional: Expo's access token, when push security is turned on for the project. */
  EXPO_ACCESS_TOKEN: z.string().optional(),
  /** Mark the refresh cookie Secure (HTTPS only). On by default in production. */
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  /** The integration tests' own database (never the app's). */
  TEST_DATABASE_URL: z.string().optional(),
  /** Redis for queues, rate limits and OTP throttling (port 6380 locally). */
  REDIS_URL: z.string().optional(),
  /** The AI service (ADR-19, apps/ai): where it listens, and the secret only the API and it know. */
  AI_SERVICE_URL: z.string().url().optional(),
  /** DEC-070: the API health address the worker watches (default: this machine's API). */
  MONITOR_API_URL: z.string().url().optional(),
  AI_SERVICE_TOKEN: z.string().min(32).optional(),
});

export type Env = z.infer<typeof envSchema>;

/** Rules that span several settings. */
function checkCombination(env: Env): string[] {
  const problems: string[] = [];
  if (env.NODE_ENV === 'production') {
    if (env.OTP_FIXED_CODE) problems.push('  OTP_FIXED_CODE: not allowed in production');
    if (env.SMS_PROVIDER === 'console')
      problems.push('  SMS_PROVIDER: production needs a real SMS provider (Q-18), not the console');
    if (env.PUSH_PROVIDER === 'console')
      problems.push('  PUSH_PROVIDER: production sends pushes through Expo (PUSH_PROVIDER=expo)');
  }
  if (env.AI_SERVICE_URL && !env.AI_SERVICE_TOKEN)
    problems.push('  AI_SERVICE_TOKEN: required with AI_SERVICE_URL (at least 32 characters)');
  return problems;
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid configuration:\n${problems}`);
  }
  const combined = checkCombination(parsed.data);
  if (combined.length) throw new Error(`Invalid configuration:\n${combined.join('\n')}`);
  return parsed.data;
}
