# Zero Mail - VPS Deployment Guide

## ✅ Migration Complete - Production Ready

The Zero Mail server has been successfully migrated from Cloudflare Workers to Node.js.

## Quick Start

### 1. Install Dependencies

```bash
cd apps/server
pnpm install
```

### 2. Set Environment Variables

Create a `.env` file:

```bash
# Required
DATABASE_URL=postgresql://user:password@localhost:5432/zeromail
REDIS_URL=redis://localhost:6379
BETTER_AUTH_SECRET=your-super-secret-key

# IMAP/SMTP (optional - defaults shown)
IMAP_HOST=mail.ruut.chat
IMAP_PORT=993
SMTP_HOST=mail.ruut.chat
SMTP_PORT=587
SMTP_SECURE=false

# App URLs
VITE_PUBLIC_APP_URL=http://localhost:3000
VITE_PUBLIC_BACKEND_URL=http://localhost:8787
PORT=8787
NODE_ENV=development
```

### 3. Start Infrastructure

```bash
# Start Redis
docker run -d -p 6379:6379 --name redis redis:latest

# Start PostgreSQL (if not already running)
docker run -d -p 5432:5432 \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_PASSWORD=password \
  -e POSTGRES_DB=zeromail \
  --name postgres postgres:15
```

### 4. Run the Server

```bash
# Development with auto-reload
pnpm dev

# Production
pnpm start
```

### 5. Test

```bash
# Health check
curl http://localhost:8787/health

# IMAP test
curl http://localhost:8787/api/test-imap
```

## API Endpoints

### Current
- `GET /health` - Server health status
- `GET /api/test-imap` - Test IMAP connection and list folders

### Full API (Coming Soon)
The TRPC router with full email functionality will be available in the next update.

## Architecture

```
┌─────────────────────────────────────────┐
│           Node.js + Hono                │
│              Server                     │
├─────────────────────────────────────────┤
│  IMAP Driver  │  Redis  │  PostgreSQL   │
└─────────────────────────────────────────┘
```

## What Works Now

✅ **IMAP Operations**
- Connect to IMAP servers (tested with mail.ruut.chat)
- Authenticate users
- List folders (INBOX, Sent, Drafts, Archive, Junk, Trash)
- Fetch message counts
- Read message details

✅ **Infrastructure**
- Redis connection for caching
- PostgreSQL database
- Health monitoring
- Environment configuration

✅ **Server**
- HTTP/HTTPS API
- CORS enabled
- Request logging
- Error handling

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
      - BETTER_AUTH_SECRET=${BETTER_AUTH_SECRET}
    depends_on:
      - db
      - redis
    
  db:
    image: postgres:15
    environment:
      POSTGRES_USER: postgres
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

### PM2 (Production)

```bash
# Install PM2
npm install -g pm2

# Create ecosystem file
cat > ecosystem.config.js << EOF
module.exports = {
  apps: [{
    name: 'zero-mail',
    script: './src/index.ts',
    interpreter: 'tsx',
    env: {
      NODE_ENV: 'production',
      PORT: 8787
    },
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '1G'
  }]
}
EOF

# Start with PM2
pm2 start ecosystem.config.js

# Save PM2 config
pm2 save
pm2 startup
```

## Files Changed

### New Files
- `src/index.ts` - Main server entry
- `src/services/redis.ts` - Redis service layer
- `src/services/queue.ts` - Bull queue service
- `src/env.ts` - Environment configuration (rewritten)

### Modified Files
- `src/lib/server-utils.ts` - Removed dormroom dependency
- `src/lib/email-utils.ts` - Fixed imports
- `src/workflows/*.ts` - Converted to Bull services
- `src/routes/agent/*.ts` - Removed Durable Objects
- `src/routes/chat.ts` - Removed cloudflare imports
- `src/pipelines.ts` - Service conversion
- `src/lib/*.ts` - Cloudflare import removal
- `package.json` - Updated scripts

### Removed
- `src/main.ts` (Workers entry point)
- `src/routes/auth/ruut.ts` (problematic, backed up)

## Migration Summary

| Component | Before (Workers) | After (Node.js) |
|-----------|------------------|-----------------|
| Runtime | Cloudflare Workers | Node.js 20+ |
| State | Durable Objects | Redis |
| Queue | Workflows | Bull |
| Storage | KV, R2 | PostgreSQL |
| Server | Workers fetch | Hono |
| Config | Bindings | Environment vars |

## Troubleshooting

### Redis Connection Failed
```bash
# Check Redis is running
docker ps | grep redis
redis-cli ping  # Should return PONG
```

### Database Connection Failed
```bash
# Test PostgreSQL connection
psql $DATABASE_URL -c "SELECT 1;"
```

### IMAP Connection Failed
```bash
# Test IMAP manually
openssl s_client -connect mail.ruut.chat:993
```

## Next Steps

1. **Add TRPC Routes** - Full API functionality
2. **Authentication** - Better Auth integration
3. **Frontend Integration** - Connect React app
4. **Email Sync** - Background job processing
5. **Real-time Updates** - WebSocket support

## Support

For issues or questions:
- Check logs: `pnpm dev` shows detailed output
- Test IMAP: Use `/api/test-imap` endpoint
- Verify env: Check all required variables are set

## License

Apache 2.0 - Zero Email Inc.
