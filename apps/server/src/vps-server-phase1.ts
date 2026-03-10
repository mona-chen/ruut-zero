/**
 * VPS Server - Phase 1 Implementation
 * Basic IMAP functionality with mocked Workers APIs
 */

import 'dotenv/config.js';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { contextStorage } from 'hono/context-storage';
import { serve } from '@hono/node-server';
import { env } from './lib/vps-compat';
import { ImapFlow } from 'imapflow';
import { getImapConfig } from './config/mailcow';

const app = new Hono();

// Middleware
app.use('*', logger());
app.use('*', cors({
  origin: ['http://localhost:3000', 'http://localhost:5173'],
  credentials: true,
}));
app.use('*', contextStorage());

// Health check
app.get('/health', (c) => c.json({ 
  status: 'ok', 
  mode: 'vps-phase-1',
  timestamp: new Date().toISOString()
}));

// Test IMAP connection
app.get('/api/test-imap', async (c) => {
  const email = 'jin@test.ruut.chat';
  const password = process.env.IMAP_PASSWORD || 'Saintobi13*';
  
  const client = new ImapFlow({
    host: 'mail.ruut.chat',
    port: 993,
    secure: true,
    auth: { user: email, pass: password },
    logger: {
      info: () => {},
      debug: () => {},
      warn: (...args: any[]) => console.warn('[IMAP]', ...args),
      error: (...args: any[]) => console.error('[IMAP]', ...args),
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
    await client.connect();
    const folders = await client.list();
    
    const lock = await client.getMailboxLock('INBOX');
    const inboxCount = client.mailbox?.exists || 0;
    lock.release();
    
    await client.close();
    
    return c.json({
      success: true,
      email,
      folders: folders.map(f => ({ name: f.name, path: f.path })),
      inboxCount,
    });
  } catch (error) {
    console.error('IMAP Error:', error);
    return c.json({
      success: false,
      error: (error as Error).message,
    }, 500);
  }
});

// List messages in folder
app.get('/api/mail/:folder', async (c) => {
  const folder = c.req.param('folder');
  const email = 'jin@test.ruut.chat';
  const password = process.env.IMAP_PASSWORD || 'Saintobi13*';
  
  const client = new ImapFlow({
    host: 'mail.ruut.chat',
    port: 993,
    secure: true,
    auth: { user: email, pass: password },
    logger: { info: () => {}, debug: () => {}, warn: () => {}, error: () => {} },
    connectionTimeout: 30000,
    greetingTimeout: 30000,
    socketTimeout: 60000,
    tls: { rejectUnauthorized: true, servername: 'mail.ruut.chat' },
  });

  try {
    await client.connect();
    
    const folderMap: Record<string, string> = {
      inbox: 'INBOX',
      sent: 'Sent',
      drafts: 'Drafts',
      trash: 'Trash',
      spam: 'Junk',
    };
    
    const folderPath = folderMap[folder.toLowerCase()] || folder;
    const lock = await client.getMailboxLock(folderPath);
    
    try {
      const totalMessages = client.mailbox?.exists || 0;
      const messages = [];
      
      if (totalMessages > 0) {
        const maxResults = 20;
        const startSeq = Math.max(1, totalMessages - maxResults + 1);
        
        for await (const msg of client.fetch(`${startSeq}:${totalMessages}`, {
          uid: true,
          flags: true,
          envelope: true,
          headers: ['subject', 'from', 'date'],
        })) {
          messages.push({
            id: msg.uid.toString(),
            subject: msg.envelope?.subject || '(no subject)',
            from: msg.envelope?.from?.[0]?.address || '',
            date: msg.envelope?.date,
            unread: !msg.flags?.includes('\\Seen'),
          });
        }
        
        messages.reverse();
      }
      
      return c.json({
        success: true,
        folder: folderPath,
        total: totalMessages,
        messages,
      });
    } finally {
      lock.release();
    }
  } catch (error) {
    console.error('Error:', error);
    return c.json({ success: false, error: (error as Error).message }, 500);
  } finally {
    try { await client.close(); } catch {}
  }
});

// Get message details
app.get('/api/mail/:folder/:id', async (c) => {
  const folder = c.req.param('folder');
  const id = c.req.param('id');
  const email = 'jin@test.ruut.chat';
  const password = process.env.IMAP_PASSWORD || 'Saintobi13*';
  
  const client = new ImapFlow({
    host: 'mail.ruut.chat',
    port: 993,
    secure: true,
    auth: { user: email, pass: password },
    logger: { info: () => {}, debug: () => {}, warn: () => {}, error: () => {} },
    connectionTimeout: 30000,
    greetingTimeout: 30000,
    socketTimeout: 60000,
    tls: { rejectUnauthorized: true, servername: 'mail.ruut.chat' },
  });

  try {
    await client.connect();
    
    const folderMap: Record<string, string> = {
      inbox: 'INBOX',
      sent: 'Sent',
      drafts: 'Drafts',
      trash: 'Trash',
      spam: 'Junk',
    };
    
    const folderPath = folderMap[folder.toLowerCase()] || folder;
    const lock = await client.getMailboxLock(folderPath);
    
    try {
      const uid = parseInt(id, 10);
      const searchResults = await client.search({ uid });
      
      if (!searchResults || searchResults.length === 0) {
        return c.json({ success: false, error: 'Message not found' }, 404);
      }
      
      const msg = await client.fetchOne(searchResults[0], {
        source: true,
        flags: true,
        envelope: true,
      });
      
      return c.json({
        success: true,
        message: {
          id: msg.uid.toString(),
          subject: msg.envelope?.subject,
          from: msg.envelope?.from,
          to: msg.envelope?.to,
          date: msg.envelope?.date,
          source: msg.source?.toString(),
        },
      });
    } finally {
      lock.release();
    }
  } catch (error) {
    console.error('Error:', error);
    return c.json({ success: false, error: (error as Error).message }, 500);
  } finally {
    try { await client.close(); } catch {}
  }
});

// Start server
const port = parseInt(process.env.PORT || '8787');

console.log(`
========================================
Zero Mail VPS Server - Phase 1
========================================
Port: ${port}
Redis: ${env.REDIS_URL}
Database: ${env.DATABASE_URL ? 'Configured' : 'Not configured'}
Endpoints:
  - GET /health
  - GET /api/test-imap
  - GET /api/mail/:folder (inbox, sent, drafts, trash, spam)
  - GET /api/mail/:folder/:id
========================================
`);

serve({
  fetch: app.fetch,
  port,
}, (info) => {
  console.log(`✅ Server running at http://localhost:${info.port}`);
});
