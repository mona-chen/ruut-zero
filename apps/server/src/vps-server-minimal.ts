/**
 * Minimal VPS Server - IMAP Test Only
 * Tests IMAP connectivity without all the Workers dependencies
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { ImapFlow } from 'imapflow';

const app = new Hono();

// Middleware
app.use('*', logger());
app.use('*', cors({
  origin: '*',
  credentials: true,
}));

// Health check
app.get('/health', (c) => c.json({ 
  status: 'ok', 
  timestamp: new Date().toISOString(),
  mode: 'vps-minimal'
}));

// Test IMAP connection
app.get('/test-imap', async (c) => {
  const email = 'jin@test.ruut.chat';
  const password = process.env.IMAP_PASSWORD || 'Saintobi13*';
  
  console.log('[Test] Starting IMAP test...');
  
  const client = new ImapFlow({
    host: 'mail.ruut.chat',
    port: 993,
    secure: true,
    auth: { user: email, pass: password },
    logger: {
      info: (...args) => console.log('[IMAP]', ...args),
      debug: () => {},
      warn: (...args) => console.warn('[IMAP]', ...args),
      error: (...args) => console.error('[IMAP]', ...args),
    },
    connectionTimeout: 30000,
    greetingTimeout: 30000,
    socketTimeout: 60000,
    tls: {
      rejectUnauthorized: true,
      servername: 'mail.ruut.chat',
    },
  });

  try {
    console.log('[Test] Connecting...');
    await client.connect();
    console.log('[Test] ✅ Connected!');
    
    console.log('[Test] Listing folders...');
    const folders = await client.list();
    console.log(`[Test] ✅ Found ${folders.length} folders`);
    
    console.log('[Test] Selecting INBOX...');
    const lock = await client.getMailboxLock('INBOX');
    let messageCount = 0;
    
    try {
      messageCount = client.mailbox?.exists || 0;
      console.log(`[Test] ✅ INBOX has ${messageCount} messages`);
    } finally {
      lock.release();
    }
    
    await client.close();
    console.log('[Test] ✅ Connection closed');
    
    return c.json({
      success: true,
      email,
      folders: folders.map(f => f.name),
      inboxCount: messageCount,
    });
  } catch (error) {
    console.error('[Test] ❌ Error:', (error as Error).message);
    return c.json({
      success: false,
      error: (error as Error).message,
      code: (error as any).code,
    }, 500);
  }
});

// Start server
const port = parseInt(process.env.PORT || '8787');

console.log(`
========================================
Zero Mail - Minimal IMAP Test Server
========================================
Port: ${port}
IMAP: mail.ruut.chat:993
Test endpoint: http://localhost:${port}/test-imap
Health check: http://localhost:${port}/health
========================================
`);

import { serve } from '@hono/node-server';

serve({
  fetch: app.fetch,
  port,
}, (info) => {
  console.log(`✅ Server running at http://localhost:${info.port}`);
});
