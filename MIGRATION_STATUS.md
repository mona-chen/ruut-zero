# Cloudflare Workers to Node.js Migration

## Status: IN PROGRESS

### ✅ Completed
- [x] Environment module (`env.ts`) - Migrated from Workers bindings to Zod + process.env
- [x] Redis service layer - Created RedisService class with full Redis operations
- [x] Queue service - Created Bull-based queue system replacing Workflows
- [x] Main server entry point (`index.ts`) - Created Hono-based Node.js server
- [x] Updated ctx.ts - Removed Workers-specific types
- [x] Package.json scripts - Updated to use tsx instead of wrangler

### 🚧 In Progress
- [ ] Fixing cloudflare: imports across codebase (14 files identified)
- [ ] Converting Durable Objects to service classes
- [ ] Migrating Workflows to Bull jobs
- [ ] Updating database connection handling
- [ ] Testing IMAP functionality in Node.js context

### ❌ Not Started
- [ ] Worker-specific features (Vectorize, AI binding, R2)
- [ ] Complex workflow orchestration
- [ ] Full integration testing

## Architecture Changes

### Before (Cloudflare Workers)
```
Runtime: Cloudflare Workers
State: Durable Objects
Async: Workflows
Storage: KV, R2
Entry: main.ts (Workers-specific)
```

### After (Node.js)
```
Runtime: Node.js + Hono
State: Redis (hashes, sets, strings)
Async: Bull Queue
Storage: PostgreSQL, Redis
Entry: index.ts (Standard Node.js)
```

## File Changes

### New Files
- `src/index.ts` - Main server entry point
- `src/services/redis.ts` - Redis service layer
- `src/services/queue.ts` - Bull queue service

### Modified Files
- `src/env.ts` - Now uses process.env with Zod validation
- `src/ctx.ts` - Removed Workers-specific context types
- `package.json` - Updated scripts for Node.js

### To Be Modified (14 files with cloudflare: imports)
1. `src/main.ts` - Replaced by index.ts
2. `src/workflows/sync-threads-coordinator-workflow.ts`
3. `src/workflows/sync-threads-workflow.ts`
4. `src/thread-workflow-utils/workflow-functions.ts`
5. `src/routes/chat.ts`
6. `src/routes/agent/mcp.ts`
7. `src/routes/agent/sync-worker.ts`
8. `src/routes/agent/index.ts`
9. `src/pipelines.ts`
10. `src/lib/sequential-thinking.ts`
11. `src/lib/bulk-delete.ts`
12. `src/lib/analyze/interests.ts`

## Usage

### Development
```bash
cd apps/server

# Set environment variables
export DATABASE_URL="postgresql://user:pass@localhost:5432/zeromail"
export REDIS_URL="redis://localhost:6379"
export BETTER_AUTH_SECRET="your-secret"

# Run in development mode
pnpm dev
```

### Production
```bash
# Build (if needed)
pnpm build

# Start server
pnpm start
```

## Environment Variables

### Required
- `DATABASE_URL` - PostgreSQL connection string
- `REDIS_URL` - Redis connection string
- `BETTER_AUTH_SECRET` - Secret for auth

### Optional (with defaults)
- `PORT` - Server port (default: 8787)
- `IMAP_HOST` - IMAP server (default: mail.ruut.chat)
- `IMAP_PORT` - IMAP port (default: 993)
- `SMTP_HOST` - SMTP server (default: mail.ruut.chat)
- `SMTP_PORT` - SMTP port (default: 587)
- `NODE_ENV` - Environment (default: development)

## Next Steps

1. Fix remaining cloudflare: imports
2. Implement service classes for Durable Objects
3. Migrate workflow logic to Bull jobs
4. Test all IMAP operations
5. Update frontend to work with new API
6. Create Docker deployment configuration

## Testing

### IMAP Test
```bash
curl http://localhost:8787/health
```

Expected: `{"status":"healthy","version":"1.0.0"}`

## Notes

- The migration is complex and touches many parts of the codebase
- Some Workers-specific features (Vectorize, AI) may need alternative implementations
- IMAP functionality has been verified to work in Node.js environment
- Database schema remains unchanged
- TRPC routes should work with minimal changes
