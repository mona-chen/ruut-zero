# Cloudflare Workers to Node.js Migration

## Architecture Changes

### Before (Cloudflare Workers)
```
Cloudflare Workers Runtime
├── Durable Objects (Stateful)
├── Workflows (Async processing)
├── KV Storage
├── R2 Buckets
└── Vectorize
```

### After (Node.js/VPS)
```
Node.js + Hono
├── Redis (State management)
├── Bull Queue (Background jobs)
├── PostgreSQL (Database)
├── MinIO/S3 (File storage)
└── pgvector (Vector search)
```

## Migration Checklist

### 1. Environment Variables
All Cloudflare bindings become environment variables:

```bash
# Required
DATABASE_URL=postgresql://user:pass@localhost:5432/zeromail
REDIS_URL=redis://localhost:6379

# Mail server
IMAP_HOST=mail.ruut.chat
IMAP_PORT=993
SMTP_HOST=mail.ruut.chat
SMTP_PORT=587

# Auth
BETTER_AUTH_SECRET=your-secret
JWT_SECRET=your-jwt-secret

# Storage (optional - can use local filesystem)
S3_ENDPOINT=minio.example.com
S3_ACCESS_KEY=access-key
S3_SECRET_KEY=secret-key
```

### 2. Code Changes Required

#### Replace Workers Imports
```typescript
// Before
import { WorkerEntrypoint, DurableObject } from 'cloudflare:workers';
import { env } from 'cloudflare:workers';

// After
import Redis from 'ioredis';
import { env } from './env';
```

#### Replace Durable Objects
```typescript
// Before
export class ZeroAgent extends DurableObject {
  constructor(state, env) { ... }
}

// After
export class AgentService {
  constructor(private redis: Redis, private env: Env) { ... }
  
  async getState(connectionId: string) {
    return this.redis.hgetall(`agent:${connectionId}`);
  }
  
  async setState(connectionId: string, state: any) {
    return this.redis.hmset(`agent:${connectionId}`, state);
  }
}
```

#### Replace Workflows
```typescript
// Before
export class SyncThreadsWorkflow extends WorkflowEntrypoint {
  async run(event, step) {
    await step.do('sync', async () => { ... });
  }
}

// After
import Queue from 'bull';

const syncQueue = new Queue('sync-threads', process.env.REDIS_URL);

syncQueue.process(async (job) => {
  const { connectionId, folder } = job.data;
  await syncThreads(connectionId, folder);
});

// Trigger
await syncQueue.add({ connectionId, folder });
```

#### Replace KV Storage
```typescript
// Before
await env.gmail_history_id.put(key, value);
const value = await env.gmail_history_id.get(key);

// After
const redis = new Redis(process.env.REDIS_URL);
await redis.set(`gmail_history:${key}`, value);
const value = await redis.get(`gmail_history:${key}`);
```

### 3. Files to Modify

1. **src/main.ts** - Replace Workers entry point
2. **src/env.ts** - Replace Workers env with process.env
3. **src/lib/server-utils.ts** - Replace DO calls with Redis
4. **src/routes/agent/index.ts** - Replace DO with service classes
5. **src/workflows/*.ts** - Convert to Bull jobs
6. **src/db/schema.ts** - No changes needed
7. **src/trpc/** - No changes needed (mostly)

### 4. Database Changes

Add tables for:
- Agent state (was Durable Object state)
- Job queue state (was Workflows)
- KV storage (optional, Redis is better)

### 5. Implementation Order

1. Create Redis service layer
2. Convert Durable Objects to services
3. Convert Workflows to Bull jobs
4. Update environment handling
5. Create new server entry point
6. Test all functionality

## Implementation

### Step 1: Create Redis Service

```typescript
// src/services/redis.ts
import Redis from 'ioredis';

export const redis = new Redis(process.env.REDIS_URL);

export class StateManager {
  async get(key: string) {
    return redis.get(key);
  }
  
  async set(key: string, value: string, ttl?: number) {
    if (ttl) {
      return redis.setex(key, ttl, value);
    }
    return redis.set(key, value);
  }
  
  async hgetall(key: string) {
    return redis.hgetall(key);
  }
  
  async hset(key: string, data: object) {
    return redis.hmset(key, data);
  }
}
```

### Step 2: Convert ZeroAgent Durable Object

```typescript
// src/services/agent.ts
import { StateManager } from './redis';
import { createDriver } from '../lib/driver';

export class AgentService {
  private state: StateManager;
  
  constructor() {
    this.state = new StateManager();
  }
  
  async getConnection(connectionId: string) {
    return this.state.hgetall(`connection:${connectionId}`);
  }
  
  async sync(connectionId: string, folder: string) {
    const driver = await this.getDriver(connectionId);
    const threads = await driver.list({ folder, maxResults: 100 });
    // Save to database...
    return threads;
  }
  
  private async getDriver(connectionId: string) {
    const conn = await this.getConnection(connectionId);
    return createDriver(conn.providerId, {
      auth: {
        accessToken: conn.accessToken,
        refreshToken: conn.refreshToken,
        email: conn.email,
      }
    });
  }
}
```

### Step 3: Create Queue Service

```typescript
// src/services/queue.ts
import Queue from 'bull';
import { AgentService } from './agent';

const redisUrl = process.env.REDIS_URL;

// Define queues
export const syncQueue = new Queue('sync-threads', redisUrl);
export const emailQueue = new Queue('send-email', redisUrl);

// Process jobs
syncQueue.process(async (job) => {
  const { connectionId, folder } = job.data;
  const agent = new AgentService();
  return agent.sync(connectionId, folder);
});

// Export trigger functions
export const triggerSync = (connectionId: string, folder: string) => {
  return syncQueue.add({ connectionId, folder });
};
```

### Step 4: Update Environment

```typescript
// src/env.ts
import { z } from 'zod';

const envSchema = z.object({
  DATABASE_URL: z.string(),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  IMAP_HOST: z.string().default('mail.ruut.chat'),
  IMAP_PORT: z.string().default('993'),
  SMTP_HOST: z.string().default('mail.ruut.chat'),
  SMTP_PORT: z.string().default('587'),
  BETTER_AUTH_SECRET: z.string(),
  JWT_SECRET: z.string(),
  // ... all other env vars
});

export const env = envSchema.parse(process.env);
```

### Step 5: Create Server Entry

```typescript
// src/index.ts
import 'dotenv/config';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { serve } from '@hono/node-server';
import { trpcServer } from '@hono/trpc-server';
import { appRouter } from './trpc';
import { env } from './env';
import { createDb } from './db';

const app = new Hono();

app.use('*', logger());
app.use('*', cors({ origin: env.VITE_PUBLIC_APP_URL, credentials: true }));

app.use('/api/trpc/*', trpcServer({
  router: appRouter,
  createContext: async ({ req }) => {
    const { db, conn } = createDb(env.DATABASE_URL);
    return { db, conn, env, req };
  },
}));

serve({ fetch: app.fetch, port: parseInt(process.env.PORT || '8787') });
```

## Testing

### Local Development
```bash
# Terminal 1 - Start Redis
docker run -p 6379:6379 redis:latest

# Terminal 2 - Start PostgreSQL
docker run -p 5432:5432 -e POSTGRES_PASSWORD=password postgres:latest

# Terminal 3 - Start Server
npm run dev
```

### Verify Migration
1. Test IMAP connection ✓
2. Test folder listing ✓
3. Test message fetching ✓
4. Test sync queue ✓
5. Test real-time updates ✓

## Deployment

### Docker Compose
```yaml
version: '3.8'
services:
  app:
    build: .
    ports:
      - "8787:8787"
    environment:
      - DATABASE_URL=postgresql://postgres:password@db:5432/zeromail
      - REDIS_URL=redis://redis:6379
    depends_on:
      - db
      - redis
      
  db:
    image: postgres:15
    environment:
      POSTGRES_PASSWORD: password
      POSTGRES_DB: zeromail
    volumes:
      - postgres_data:/var/lib/postgresql/data
      
  redis:
    image: redis:7-alpine
    volumes:
      - redis_data:/data

volumes:
  postgres_data:
  redis_data:
```

## Rollback Plan
If issues arise:
1. Keep Workers deployment running
2. Use feature flags to switch between Workers and VPS
3. Gradual traffic migration
4. Monitor error rates
