# Cloudflare Workers to Node.js Migration Plan

## Current Architecture (Workers)
```
┌─────────────────────────────────────────────────────────┐
│           Cloudflare Workers Runtime                    │
├─────────────────────────────────────────────────────────┤
│  Durable Objects  │  Workflows  │  KV  │  R2  │  AI   │
└─────────────────────────────────────────────────────────┘
```

## Target Architecture (Node.js/VPS)
```
┌─────────────────────────────────────────────────────────┐
│              Node.js + Express/Hono                     │
├─────────────────────────────────────────────────────────┤
│  Redis (DO/KV/Queue)  │  PostgreSQL  │  Bull Queue   │
└─────────────────────────────────────────────────────────┘
```

## Component Mapping

| Cloudflare Workers | Node.js Equivalent | Effort |
|-------------------|-------------------|---------|
| Durable Objects | Redis + in-memory state | High |
| Workflows | Bull Queue | Medium |
| KV Namespaces | Redis | Low |
| R2 Buckets | MinIO / AWS S3 | Medium |
| DurableObjectNamespace | Redis key patterns | Medium |
| RPC calls | HTTP API calls | Medium |
| env.HYPERDRIVE | process.env.DATABASE_URL | Low |

## Implementation Order

1. **Create compatibility layer** (mock Workers APIs)
2. **Replace KV with Redis**
3. **Replace Durable Objects with Redis state**
4. **Replace Workflows with Bull**
5. **Update database layer**
6. **Create VPS server**
7. **Test everything**

## Estimated Time
- **Phase 1** (Core compatibility): 2-3 days
- **Phase 2** (DO replacement): 3-4 days
- **Phase 3** (Testing & fixes): 2-3 days
- **Total**: ~1-2 weeks for full port

## Trade-offs
- **Pros**: Full Node.js compatibility, easier local dev, VPS deployable
- **Cons**: Lose Workers auto-scaling, need to manage Redis/DB yourself

## Recommendation
Start with Phase 1 to get basic functionality working, then incrementally migrate features.
