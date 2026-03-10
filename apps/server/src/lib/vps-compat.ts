/**
 * Cloudflare Workers Compatibility Layer for Node.js
 * Mocks Workers APIs to enable running on VPS
 */

import Redis from 'ioredis';

// Initialize Redis connection
export const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');

// Mock KV Namespace using Redis
export class MockKV {
  constructor(private prefix: string) {}

  async get(key: string): Promise<string | null> {
    return redis.get(`${this.prefix}:${key}`);
  }

  async put(key: string, value: string): Promise<void> {
    await redis.set(`${this.prefix}:${key}`, value);
  }

  async delete(key: string): Promise<void> {
    await redis.del(`${this.prefix}:${key}`);
  }

  async list(options?: { prefix?: string; limit?: number }): Promise<{ keys: { name: string }[] }> {
    const pattern = options?.prefix 
      ? `${this.prefix}:${options.prefix}*` 
      : `${this.prefix}:*`;
    const keys = await redis.keys(pattern);
    return { 
      keys: keys.slice(0, options?.limit || 1000).map(k => ({ 
        name: k.replace(`${this.prefix}:`, '') 
      })) 
    };
  }
}

// Mock Durable Object State
export class MockDurableObjectState {
  private storage: Map<string, any> = new Map();

  async get(keys: string[]): Promise<Map<string, any>> {
    const result = new Map();
    for (const key of keys) {
      result.set(key, this.storage.get(key));
    }
    return result;
  }

  async put(data: Record<string, any>): Promise<void> {
    for (const [key, value] of Object.entries(data)) {
      this.storage.set(key, value);
    }
  }

  async delete(keys: string[]): Promise<void> {
    for (const key of keys) {
      this.storage.delete(key);
    }
  }
}

// Mock Durable Object
export class MockDurableObject {
  protected state: MockDurableObjectState;
  protected env: any;
  protected ctx: any;

  constructor(state: MockDurableObjectState, env: any) {
    this.state = state;
    this.env = env;
    this.ctx = { waitUntil: () => {} };
  }
}

// Mock DurableObjectNamespace
export class MockDurableObjectNamespace {
  constructor(private name: string) {}

  get(id: string): any {
    // Return a mock stub that stores state in Redis
    const state = new MockDurableObjectState();
    return {
      fetch: async (request: Request) => {
        // Route to appropriate handler based on URL
        return new Response('Not implemented', { status: 501 });
      },
      id: { toString: () => id },
    };
  }

  idFromName(name: string): string {
    return `${this.name}:${name}`;
  }
}

// Mock Workflow
export class MockWorkflow {
  async create(event: any): Promise<void> {
    console.log('[MockWorkflow] Created workflow with event:', event);
  }
}

// Mock Environment
export const mockEnv = {
  gmail_history_id: new MockKV('gmail_history'),
  gmail_processing_threads: new MockKV('gmail_processing'),
  subscribed_accounts: new MockKV('subscribed'),
  connection_labels: new MockKV('labels'),
  prompts_storage: new MockKV('prompts'),
  gmail_sub_age: new MockKV('sub_age'),
  pending_emails_status: new MockKV('pending_status'),
  pending_emails_payload: new MockKV('pending_payload'),
  scheduled_emails: new MockKV('scheduled'),
  snoozed_emails: new MockKV('snoozed'),
  ZERO_AGENT: new MockDurableObjectNamespace('ZeroAgent'),
  ZERO_MCP: new MockDurableObjectNamespace('ZeroMCP'),
  ZERO_DB: new MockDurableObjectNamespace('ZeroDB'),
  ZERO_DRIVER: new MockDurableObjectNamespace('ZeroDriver'),
  THINKING_MCP: new MockDurableObjectNamespace('ThinkingMCP'),
  WORKFLOW_RUNNER: new MockDurableObjectNamespace('WorkflowRunner'),
  THREAD_SYNC_WORKER: new MockDurableObjectNamespace('ThreadSyncWorker'),
  SHARD_REGISTRY: new MockDurableObjectNamespace('ShardRegistry'),
  SYNC_THREADS_WORKFLOW: new MockWorkflow(),
  SYNC_THREADS_COORDINATOR_WORKFLOW: new MockWorkflow(),
  THREADS_BUCKET: {
    get: async (key: string) => {
      const value = await redis.get(`threads_bucket:${key}`);
      if (!value) return null;
      return {
        text: async () => value,
      };
    },
    put: async (key: string, value: any) => {
      await redis.set(`threads_bucket:${key}`, typeof value === 'string' ? value : JSON.stringify(value));
    },
    delete: async (key: string) => {
      await redis.del(`threads_bucket:${key}`);
    },
  },
  VECTORIZE: {
    query: async () => ({ matches: [] }),
    upsert: async () => {},
    getByIds: async (ids: string[]) => [],
  },
  VECTORIZE_MESSAGE: {
    query: async () => ({ matches: [] }),
    upsert: async () => {},
    getByIds: async (ids: string[]) => [],
  },
  HYPERDRIVE: {
    connectionString: process.env.DATABASE_URL || '',
  },
  AI: {
    run: async (model: string, inputs: any) => {
      // Mock AI responses
      return { response: 'Mock AI response' };
    },
  },
  thread_queue: { send: async () => {} },
  subscribe_queue: { send: async () => {} },
  send_email_queue: { send: async () => {} },
  // Environment variables from process.env
  get JWT_SECRET() { return process.env.JWT_SECRET || 'secret'; },
  get ELEVENLABS_API_KEY() { return process.env.ELEVENLABS_API_KEY || ''; },
  get DISABLE_CALLS() { return process.env.DISABLE_CALLS || 'true'; },
  get VOICE_SECRET() { return process.env.VOICE_SECRET || ''; },
  get GOOGLE_S_ACCOUNT() { return process.env.GOOGLE_S_ACCOUNT || '{}'; },
  get DROP_AGENT_TABLES() { return process.env.DROP_AGENT_TABLES || 'false'; },
  get THREAD_SYNC_MAX_COUNT() { return process.env.THREAD_SYNC_MAX_COUNT || '60'; },
  get THREAD_SYNC_LOOP() { return process.env.THREAD_SYNC_LOOP || 'false'; },
  get DISABLE_WORKFLOWS() { return process.env.DISABLE_WORKFLOWS || 'true'; },
  get AUTORAG_ID() { return process.env.AUTORAG_ID || ''; },
  get USE_OPENAI() { return process.env.USE_OPENAI || 'true'; },
  get CLOUDFLARE_ACCOUNT_ID() { return process.env.CLOUDFLARE_ACCOUNT_ID || ''; },
  get CLOUDFLARE_API_TOKEN() { return process.env.CLOUDFLARE_API_TOKEN || ''; },
  get MEET_AUTH_HEADER() { return process.env.MEET_AUTH_HEADER || ''; },
  get OTEL_EXPORTER_OTLP_ENDPOINT() { return process.env.OTEL_EXPORTER_OTLP_ENDPOINT || ''; },
  get OTEL_SERVICE_NAME() { return process.env.OTEL_SERVICE_NAME || 'zero-email-server-local'; },
  get DD_API_KEY() { return process.env.DD_API_KEY || ''; },
  get DD_APP_KEY() { return process.env.DD_APP_KEY || ''; },
  get DD_SITE() { return process.env.DD_SITE || 'datadoghq.com'; },
  get VITE_PUBLIC_APP_URL() { return process.env.VITE_PUBLIC_APP_URL || 'http://localhost:3000'; },
  get VITE_PUBLIC_BACKEND_URL() { return process.env.VITE_PUBLIC_BACKEND_URL || 'http://localhost:8787'; },
  get DATABASE_URL() { return process.env.DATABASE_URL || ''; },
  get BETTER_AUTH_SECRET() { return process.env.BETTER_AUTH_SECRET || ''; },
  get BETTER_AUTH_URL() { return process.env.BETTER_AUTH_URL || ''; },
  get COOKIE_DOMAIN() { return process.env.COOKIE_DOMAIN || 'localhost'; },
  get GOOGLE_CLIENT_ID() { return process.env.GOOGLE_CLIENT_ID || ''; },
  get GOOGLE_CLIENT_SECRET() { return process.env.GOOGLE_CLIENT_SECRET || ''; },
  get USE_DIRECT_REDIS() { return process.env.USE_DIRECT_REDIS || 'true'; },
  get REDIS_URL() { return process.env.REDIS_URL || 'redis://localhost:6379'; },
  get REDIS_TOKEN() { return process.env.REDIS_TOKEN || ''; },
  get RESEND_API_KEY() { return process.env.RESEND_API_KEY || ''; },
  get OPENAI_API_KEY() { return process.env.OPENAI_API_KEY || ''; },
  get PERPLEXITY_API_KEY() { return process.env.PERPLEXITY_API_KEY || ''; },
  get OPENAI_MODEL() { return process.env.OPENAI_MODEL || 'gpt-4'; },
  get OPENAI_MINI_MODEL() { return process.env.OPENAI_MINI_MODEL || 'gpt-4-mini'; },
  get AI_SYSTEM_PROMPT() { return process.env.AI_SYSTEM_PROMPT || ''; },
  get NODE_ENV() { return process.env.NODE_ENV || 'development'; },
  get AUTUMN_SECRET_KEY() { return process.env.AUTUMN_SECRET_KEY || ''; },
  get TWILIO_ACCOUNT_SID() { return process.env.TWILIO_ACCOUNT_SID || ''; },
  get TWILIO_AUTH_TOKEN() { return process.env.TWILIO_AUTH_TOKEN || ''; },
  get TWILIO_PHONE_NUMBER() { return process.env.TWILIO_PHONE_NUMBER || ''; },
  get ZERO_API_KEY() { return process.env.ZERO_API_KEY || ''; },
  get PLAYWRIGHT_SESSION_TOKEN() { return process.env.PLAYWRIGHT_SESSION_TOKEN || ''; },
  get PLAYWRIGHT_SESSION_DATA() { return process.env.PLAYWRIGHT_SESSION_DATA || ''; },
  get EMAIL() { return process.env.EMAIL || ''; },
};

// Export for use in other modules
export const env = mockEnv;
