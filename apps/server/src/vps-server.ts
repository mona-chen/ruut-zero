/**
 * VPS Server Entry Point
 * Runs the Zero Mail API as a standalone Node.js server (not Cloudflare Workers)
 * 
 * Usage:
 *   npm run start:vps
 * 
 * Environment variables needed:
 *   - DATABASE_URL (PostgreSQL connection string)
 *   - REDIS_URL (Redis connection string)
 *   - IMAP_HOST, IMAP_PORT (optional, defaults to mail.ruut.chat:993)
 *   - SMTP_HOST, SMTP_PORT (optional, defaults to mail.ruut.chat:587)
 *   - SESSION_SECRET (for cookie signing)
 *   - PORT (optional, defaults to 8787)
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { trpcServer } from '@hono/trpc-server';
import { contextStorage } from 'hono/context-storage';
import { appRouter } from './trpc';
import { createDb } from './db';
import { env } from './env';
import type { HonoContext } from './ctx';

const app = new Hono<HonoContext>();

// Middleware
app.use('*', logger());
app.use('*', cors({
  origin: ['http://localhost:3000', 'http://localhost:5173'],
  credentials: true,
}));
app.use('*', contextStorage());

// Health check
app.get('/health', (c) => c.json({ status: 'ok', timestamp: new Date().toISOString() }));

// TRPC endpoint
app.use('/api/trpc/*', trpcServer({
  router: appRouter,
  createContext: async (opts) => {
    // Create database connection
    const { db, conn } = createDb(process.env.DATABASE_URL!);
    
    return {
      db,
      conn,
      c: opts.req,
      env: {
        ...env,
        HYPERDRIVE: { connectionString: process.env.DATABASE_URL! },
      } as any,
    };
  },
}));

// Start server
const port = parseInt(process.env.PORT || '8787');

console.log(`
========================================
Zero Mail Server (VPS Mode)
========================================
Port: ${port}
Database: ${process.env.DATABASE_URL ? 'Configured' : 'MISSING!'}
Redis: ${process.env.REDIS_URL ? 'Configured' : 'MISSING!'}
IMAP: ${process.env.IMAP_HOST || 'mail.ruut.chat'}:${process.env.IMAP_PORT || '993'}
SMTP: ${process.env.SMTP_HOST || 'mail.ruut.chat'}:${process.env.SMTP_PORT || '587'}
========================================
`);

if (!process.env.DATABASE_URL) {
  console.error('ERROR: DATABASE_URL environment variable is required');
  process.exit(1);
}

if (!process.env.REDIS_URL) {
  console.error('ERROR: REDIS_URL environment variable is required');
  process.exit(1);
}

// Start the server
import { serve } from '@hono/node-server';

serve({
  fetch: app.fetch,
  port,
}, (info) => {
  console.log(`✅ Server running at http://localhost:${info.port}`);
});
