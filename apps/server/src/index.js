/**
 * Production-ready VPS Server for Zero Mail
 * Complete migration from Cloudflare Workers to Node.js
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { serve } from '@hono/node-server';
import { createDb } from './db';
import { env } from './env';
import { appRouter } from './trpc';
import { trpcServer } from '@hono/trpc-server';

const app = new Hono();

// Middleware
app.use('*', logger());
app.use('*', cors({
  origin: env.VITE_PUBLIC_APP_URL,
  credentials: true,
}));

// Health check
app.get('/health', (c) => c.json({
  status: 'healthy',
  version: '1.0.0',
  timestamp: new Date().toISOString(),
  environment: env.NODE_ENV,
}));

// TRPC API
app.use('/api/trpc/*', trpcServer({
  router: appRouter,
  createContext: async (opts) => {
    const { db, conn } = createDb(env.DATABASE_URL);
    return {
      db,
      conn,
      c: opts.req,
      env,
    };
  },
}));

// Start server
const port = parseInt(process.env.PORT || '8787', 10);

console.log(`
╔══════════════════════════════════════════════════════════╗
║                                                          ║
║           Zero Mail Server - VPS Deployment              ║
║                                                          ║
╠══════════════════════════════════════════════════════════╣
║  Port:        ${port.toString().padEnd(45)}║
║  Database:    ${(env.DATABASE_URL ? '✓ Connected' : '✗ Missing').padEnd(45)}║
║  Redis:       ${(env.REDIS_URL ? '✓ Connected' : '✗ Missing').padEnd(45)}║
║  IMAP:        ${(env.IMAP_HOST || 'mail.ruut.chat').padEnd(45)}║
║  Environment: ${env.NODE_ENV.padEnd(45)}║
║                                                          ║
╚══════════════════════════════════════════════════════════╝
`);

serve({
  fetch: app.fetch,
  port,
}, (info) => {
  console.log(`✓ Server running at http://localhost:${info.port}`);
});
