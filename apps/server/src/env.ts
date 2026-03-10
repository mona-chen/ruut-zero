import { config } from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Redis from 'ioredis';
import { z } from 'zod';
import type { ImapConfig, SmtpConfig } from './config/mailcow';
import {
  snoozedEmailsKV,
  gmailProcessingThreadsKV,
  pendingEmailsStatusKV,
  pendingEmailsPayloadKV,
  scheduledEmailsKV,
} from './lib/nodejs/kv';
import { subscribeQueue, sendEmailQueue } from './lib/nodejs/queue';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load .env from the monorepo root (3 levels up from src/env.ts)
config({ path: resolve(__dirname, '../../../.env') });

const envSchema = z.object({
  DATABASE_URL: z.string(),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  IMAP_HOST: z.string().default('mail.ruut.chat'),
  IMAP_PORT: z.coerce.number().default(993),
  SMTP_HOST: z.string().default('mail.ruut.chat'),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_SECURE: z.coerce.boolean().default(false),
  BETTER_AUTH_SECRET: z.string(),
  BETTER_AUTH_URL: z.string().default('http://localhost:8787'),
  COOKIE_DOMAIN: z.string().default('localhost'),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  USE_DIRECT_REDIS: z.coerce.boolean().default(true),
  REDIS_TOKEN: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  PERPLEXITY_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().default('gpt-4'),
  OPENAI_MINI_MODEL: z.string().default('gpt-4-mini'),
  AI_SYSTEM_PROMPT: z.string().optional(),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  AUTUMN_SECRET_KEY: z.string().optional(),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_PHONE_NUMBER: z.string().optional(),
  ZERO_API_KEY: z.string().optional(),
  VITE_PUBLIC_APP_URL: z.string().default('http://localhost:3000'),
  VITE_PUBLIC_BACKEND_URL: z.string().default('http://localhost:8787'),
  PORT: z.coerce.number().default(8787),
  JWT_SECRET: z.string().default('secret'),
  ELEVENLABS_API_KEY: z.string().optional(),
  DISABLE_CALLS: z.coerce.boolean().default(true),
  VOICE_SECRET: z.string().optional(),
  GOOGLE_S_ACCOUNT: z.string().optional(),
  DROP_AGENT_TABLES: z.coerce.boolean().default(false),
  THREAD_SYNC_MAX_COUNT: z.coerce.number().default(60),
  THREAD_SYNC_LOOP: z.coerce.boolean().default(false),
  DISABLE_WORKFLOWS: z.coerce.boolean().default(false),
  AUTORAG_ID: z.string().optional(),
  USE_OPENAI: z.coerce.boolean().default(true),
  CLOUDFLARE_ACCOUNT_ID: z.string().optional(),
  CLOUDFLARE_API_TOKEN: z.string().optional(),
  MEET_AUTH_HEADER: z.string().optional(),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().optional(),
  OTEL_SERVICE_NAME: z.string().default('zero-email-server-local'),
  DD_API_KEY: z.string().optional(),
  DD_APP_KEY: z.string().optional(),
  DD_SITE: z.string().default('datadoghq.com'),
  PLAYWRIGHT_SESSION_TOKEN: z.string().optional(),
  PLAYWRIGHT_SESSION_DATA: z.string().optional(),
  EMAIL: z.string().optional(),
  MICROSOFT_CLIENT_ID: z.string().optional(),
  MICROSOFT_CLIENT_SECRET: z.string().optional(),
  ARCADE_API_KEY: z.string().optional(),
  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  GROQ_API_KEY: z.string().optional(),
  COMPOSIO_API_KEY: z.string().optional(),
  BRAIN_URL: z.string().optional(),
  BASE_URL: z.string().default('http://localhost:8787'),
  GOOGLE_REDIRECT_URI: z.string().default('http://localhost:8787/auth/google/callback'),
  HISTORY_OFFSET: z.string().optional(),
  ZERO_CLIENT_ID: z.string().optional(),
  ZERO_CLIENT_SECRET: z.string().optional(),
  BETTER_AUTH_TRUSTED_ORIGINS: z.string().default('http://localhost:3000'),
  VITE_PUBLIC_POSTHOG_KEY: z.string().optional(),
  VITE_PUBLIC_POSTHOG_HOST: z.string().optional(),
  REACT_SCAN: z.string().optional(),
  VITE_PUBLIC_ELEVENLABS_AGENT_ID: z.string().optional(),
  AXIOM_API_TOKEN: z.string().optional(),
  AXIOM_DATASET: z.string().optional(),
  DEV_PROXY: z.string().optional(),
  MEET_API_URL: z.string().optional(),
  ENABLE_MEET: z.enum(['true', 'false']).default('false'),
  OTEL_EXPORTER_OTLP_HEADERS: z.string().optional(),
  SHARED_SECRET: z.string().optional(),
  EARLY_ACCESS_ENABLED: z.string().optional(),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().optional(),
  GOOGLE_APPLICATION_CREDENTIALS: z.string().optional(),
  IMAP_PASSWORD: z.string().optional(),
});

// Parse the environment first
const parsedEnv = envSchema.parse(process.env);

// Add Cloudflare Workers bindings for VPS compatibility using Redis
export const env = {
  ...parsedEnv,
  // Queue bindings using Redis
  subscribe_queue: subscribeQueue,
  send_email_queue: sendEmailQueue,
  // KV storage bindings using Redis
  snoozed_emails: snoozedEmailsKV,
  gmail_processing_threads: gmailProcessingThreadsKV,
  pending_emails_status: pendingEmailsStatusKV,
  pending_emails_payload: pendingEmailsPayloadKV,
  scheduled_emails: scheduledEmailsKV,
  // AI binding (stub for VPS mode - implement with OpenAI if needed)
  AI: {
    run: async (model: string, inputs: unknown) => {
      console.log('[AI Stub] AI.run:', { model, inputs });
      throw new Error('AI binding not available in VPS mode. Use @ai-sdk/openai instead.');
    },
  },
} as const;

export const redis = new Redis(env.REDIS_URL);

redis.on('error', (err) => {
  console.error('Redis connection error:', err);
});

redis.on('connect', () => {
  console.log('Redis connected');
});

export type ZeroEnv = typeof env;
