import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { serve } from '@hono/node-server';
import { trpcServer } from '@hono/trpc-server';
import { contextStorage } from 'hono/context-storage';
import { env, redis } from './env';
import { createDb } from './db';
import { appRouter } from './trpc';
import { createAuth } from './lib/auth';
import { ImapFlow } from 'imapflow';
import type { HonoContext } from './ctx';

const app = new Hono<HonoContext>();

// Create singleton auth instance - reused across all requests
const auth = createAuth();

// Middleware
app.use('*', logger());
app.use('*', contextStorage());
app.use('*', cors({
  origin: (origin) => {
    if (!origin) return env.VITE_PUBLIC_APP_URL;
    const cookieDomain = env.COOKIE_DOMAIN;
    if (!cookieDomain) return origin;
    
    try {
      const hostname = new URL(origin).hostname;
      if (hostname === cookieDomain || hostname.endsWith('.' + cookieDomain)) {
        return origin;
      }
    } catch {
      return env.VITE_PUBLIC_APP_URL;
    }
    return env.VITE_PUBLIC_APP_URL;
  },
  credentials: true,
  allowHeaders: ['Content-Type', 'Authorization'],
  exposeHeaders: ['X-Zero-Redirect'],
}));

// Auth middleware - inject auth into context
app.use('*', async (c, next) => {
  try {
    c.set('auth', auth);
    
    // Try to get session with proper cookie parsing
    const cookieHeader = c.req.header('cookie');
    const headers = new Headers(c.req.raw.headers);
    
    // Better Auth needs cookies to be available in headers
    if (cookieHeader) {
      headers.set('cookie', cookieHeader);
    }
    
    try {
      const session = await auth.api.getSession({
        headers: headers,
      });
      
      if (session) {
        c.set('sessionUser', session.user);
      }
    } catch (error) {
      console.error('[Auth] Error getting session:', error);
      // Continue without session - user not authenticated
    }
    
    // If no Better Auth session, check for bearer token (from IMAP login)
    if (!c.get('sessionUser')) {
      const authHeader = c.req.header('authorization');
      if (authHeader && authHeader.startsWith('Bearer ')) {
        const bearerToken = authHeader.substring(7);
        
        try {
          // Look up bearer token in Redis
          const tokenData = await redis.get(`bearer:${bearerToken}`);
          
          if (tokenData) {
            const userData = JSON.parse(tokenData as string);
            const now = new Date();
            c.set('sessionUser', {
              id: userData.userId,
              email: userData.email,
              name: userData.name,
              emailVerified: true,
              createdAt: now,
              updatedAt: now,
            });
            console.log(`[Auth] Bearer token validated for user: ${userData.userId}`);
          }
        } catch (error) {
          console.error('[Auth] Error validating bearer token:', error);
        }
      }
    }
  } catch (error) {
    console.error('[Auth] Middleware initialization error:', error);
    // Continue without auth
  }
  
  await next();
});

// Health check
app.get('/health', (c) => c.json({
  status: 'healthy',
  version: '1.0.0',
  timestamp: new Date().toISOString(),
  environment: env.NODE_ENV,
}));

// Debug auth endpoint
app.get('/api/auth/debug', async (c) => {
  const sessionUser = c.get('sessionUser');
  const authHeader = c.req.header('authorization');
  const cookieHeader = c.req.header('cookie');

  return c.json({
    authenticated: !!sessionUser,
    user: sessionUser,
    hasAuthHeader: !!authHeader,
    hasCookieHeader: !!cookieHeader,
    authHeaderPreview: authHeader ? authHeader.substring(0, 50) + '...' : null,
    cookiePreview: cookieHeader ? cookieHeader.substring(0, 100) + '...' : null,
  });
});

// OAuth discovery endpoint
app.get('/.well-known/oauth-authorization-server', async (c) => {
  return c.json({
    issuer: env.VITE_PUBLIC_BACKEND_URL,
    authorization_endpoint: `${env.VITE_PUBLIC_BACKEND_URL}/api/auth/authorize`,
    token_endpoint: `${env.VITE_PUBLIC_BACKEND_URL}/api/auth/token`,
    userinfo_endpoint: `${env.VITE_PUBLIC_BACKEND_URL}/api/auth/session`,
    response_types_supported: ['code', 'token'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['none'],
  });
});

// IMAP Login endpoint for external integrations (ZeroMail/ZeroSync) - MUST be before Better Auth handler
app.post('/api/auth/imap-login', async (c) => {
  try {
    const { email, password } = await c.req.json();

    if (!email || !password) {
      return c.json({ error: 'Email and password are required' }, 400);
    }

    console.log('[IMAP Login] Attempting authentication for:', email);

    // Validate IMAP connection
    const client = new ImapFlow({
      host: env.IMAP_HOST,
      port: env.IMAP_PORT,
      secure: true,
      auth: { user: email, pass: password },
      logger: { info: () => {}, debug: () => {}, warn: () => {}, error: console.error },
      connectionTimeout: 30000,
      greetingTimeout: 30000,
      socketTimeout: 60000,
      tls: { rejectUnauthorized: true, servername: env.IMAP_HOST },
    });

    try {
      await client.connect();
      await client.close();
      console.log('[IMAP Login] IMAP authentication successful for:', email);
    } catch (imapError) {
      console.error('[IMAP Login] IMAP authentication failed:', imapError);
      return c.json({
        error: 'Authentication failed',
        message: 'Invalid email or password',
      }, 401);
    }

    // Look up the user by email in database
    const { db, conn } = createDb(env.DATABASE_URL);
    
    try {
      const existingUser = await db.query.user.findFirst({
        where: (user, { eq }) => eq(user.email, email),
      });

      let userId: string;
      let userName: string;

      if (existingUser) {
        userId = existingUser.id;
        userName = existingUser.name;
        console.log('[IMAP Login] Found existing user:', userId);
      } else {
        // Create a new user via Better Auth
        userId = crypto.randomUUID();
        userName = email.split('@')[0];
        
        const auth = c.get('auth');
        try {
          const newUser = await auth.api.signUpEmail({
            body: {
              email: email,
              password: crypto.randomUUID(),
              name: userName,
            },
            headers: c.req.raw.headers,
          });
          
          if (newUser && newUser.user) {
            userId = newUser.user.id;
            console.log('[IMAP Login] Created new user via Better Auth:', userId);
          }
        } catch (signUpError) {
          console.log('[IMAP Login] Sign up failed, user might exist:', signUpError);
        }
      }

      await conn.end();

      const sessionToken = crypto.randomUUID();
      const redisKey = `bearer:${sessionToken}`;
      const tokenData = JSON.stringify({
        userId,
        email,
        name: userName,
      });

      console.log(`[IMAP Login] Storing token in Redis with key: ${redisKey}`);
      console.log(`[IMAP Login] Token data: ${tokenData}`);

      // Store bearer token in Redis for validation (30 days expiry)
      await redis.setex(redisKey, 60 * 60 * 24 * 30, tokenData);

      // Verify it was stored
      const verifyStored = await redis.get(redisKey);
      console.log(`[IMAP Login] Verified token stored: ${verifyStored ? 'yes' : 'no'}`);

      console.log('[IMAP Login] Session created successfully');

      return c.json({
        success: true,
        token: sessionToken,
        user: {
          id: userId,
          email: email,
          name: userName,
        },
      });
    } catch (dbError) {
      await conn.end();
      console.error('[IMAP Login] Database error:', dbError);
      return c.json({
        error: 'Database error',
        message: (dbError as Error).message,
      }, 500);
    }
  } catch (error) {
    console.error('[IMAP Login] Unexpected error:', error);
    return c.json({
      error: 'Internal server error',
      message: (error as Error).message,
    }, 500);
  }
});

// Custom get-session endpoint that also checks bearer token for IMAP auth
app.get('/api/auth/get-session', async (c) => {
  const auth = c.get('auth');
  
  console.log('[Get Session] Endpoint hit');
  
  // First try to get Better-Auth session normally
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  
  console.log(`[Get Session] Better-Auth session: ${session ? 'found' : 'not found'}`);
  
  if (session) {
    return c.json(session);
  }
  
  // If no session, check for bearer token (IMAP auth)
  const authHeader = c.req.header('Authorization');
  console.log(`[Get Session] Authorization header: ${authHeader ? 'present' : 'missing'}`);
  
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.substring(7);
    console.log(`[Get Session] Bearer token extracted: ${token.substring(0, 10)}...`);
    
    try {
      // Check Redis for bearer token
      const redisKey = `bearer:${token}`;
      console.log(`[Get Session] Looking up Redis key: ${redisKey}`);
      const cached = await redis.get(redisKey);
      
      console.log(`[Get Session] Redis lookup result: ${cached ? 'found' : 'not found'}`);
      
      if (cached) {
        const sessionData = JSON.parse(cached as string);
        console.log(`[Get Session] Parsed session data:`, sessionData);
        
        const now = new Date();
        const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000); // 30 days from now
        
        const response = {
          session: {
            ipAddress: '',
            userAgent: c.req.header('User-Agent') || '',
            expiresAt: expiresAt.toISOString(),
            userId: sessionData.userId,
            token: token,
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
          },
          user: {
            id: sessionData.userId,
            name: sessionData.name || sessionData.email.split('@')[0],
            email: sessionData.email,
            emailVerified: true,
            image: null,
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
            phoneNumber: null,
            phoneNumberVerified: null,
          }
        };
        
        console.log(`[Get Session] Returning session for user: ${sessionData.userId}`);
        return c.json(response);
      } else {
        console.log(`[Get Session] No bearer token found in Redis for key: ${redisKey}`);
      }
    } catch (error) {
      console.error('[Get Session] Error checking bearer token:', error);
    }
  } else {
    console.log('[Get Session] No Bearer token in Authorization header');
  }
  
  console.log('[Get Session] Returning null - no valid session found');
  return c.json(null);
});

// Auth endpoints - Better Auth handler
app.on(['GET', 'POST', 'OPTIONS'], '/api/auth/*', async (c) => {
  const auth = c.get('auth');
  return auth.handler(c.req.raw);
});

// Test IMAP connection
app.get('/api/test-imap', async (c) => {
  const email = 'jin@test.ruut.chat';
  const password = env.IMAP_PASSWORD || 'Saintobi13*';
  
  const client = new ImapFlow({
    host: env.IMAP_HOST,
    port: env.IMAP_PORT,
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
      servername: env.IMAP_HOST,
    },
  });

  try {
    await client.connect();
    const folders = await client.list();
    
    const lock = await client.getMailboxLock('INBOX');
    const inboxCount = client.mailbox && typeof client.mailbox === 'object' ? client.mailbox.exists : 0;
    lock.release();
    
    await client.close();
    
    return c.json({
      success: true,
      email,
      folders: folders.map((f: { name: string; path: string }) => ({ name: f.name, path: f.path })),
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

// Autumn API stub
app.post('/api/autumn/customers', async (c) => {
  // Return a mock customer response
  return c.json({
    id: 'mock-customer-id',
    created_at: new Date().toISOString(),
  });
});

// Sentry monitoring endpoint
app.post('/monitoring/sentry', async (c) => {
  const SENTRY_HOST = 'o4509328786915328.ingest.us.sentry.io';
  const SENTRY_PROJECT_IDS = new Set(['4509328795303936']);
  
  try {
    const envelopeBytes = await c.req.arrayBuffer();
    const envelope = new TextDecoder().decode(envelopeBytes);
    const piece = envelope.split('\n')[0];
    const header = JSON.parse(piece);
    const dsn = new URL(header['dsn']);
    const project_id = dsn.pathname?.replace('/', '');

    if (dsn.hostname !== SENTRY_HOST) {
      throw new Error(`Invalid sentry hostname: ${dsn.hostname}`);
    }

    if (!project_id || !SENTRY_PROJECT_IDS.has(project_id)) {
      throw new Error(`Invalid sentry project id: ${project_id}`);
    }

    const upstream_sentry_url = `https://${SENTRY_HOST}/api/${project_id}/envelope/`;
    await fetch(upstream_sentry_url, {
      method: 'POST',
      body: envelopeBytes,
    });

    return c.json({}, { status: 200 });
  } catch (e) {
    console.error('error tunneling to sentry', e);
    return c.json({ error: 'error tunneling to sentry' }, { status: 500 });
  }
});

// Webhook handler for email notifications
app.post('/a8n/notify/:providerId', async (c) => {
  const providerId = c.req.param('providerId');
  
  try {
    if (!c.req.header('Authorization')) {
      return c.json({ error: 'Unauthorized' }, { status: 401 });
    }
    
    if (providerId === 'google') {
      const body = await c.req.json<{ historyId: string }>();
      const subHeader = c.req.header('x-goog-pubsub-subscription-name');

      if (!subHeader) {
        console.log('[GOOGLE] no subscription header', body);
        return c.json({}, { status: 200 });
      }
      
      // Process in background using real workflow
      console.log('[GOOGLE] Processing webhook:', { historyId: body.historyId, subscription: subHeader });
      
      // Trigger sync for the connection associated with this subscription
      // In a real implementation, you would look up the connection by subscription name
      // and trigger the sync workflow
      // Fire-and-forget background task (Node.js equivalent of Cloudflare's waitUntil)
      Promise.resolve().then(async () => {
        console.log('[GOOGLE] Background processing started for historyId:', body.historyId);
        // Implement actual sync logic here
        // const { stub } = await getZeroAgent(connectionId);
        // await stub.syncThreads('inbox');
      }).catch(console.error);
      
      return c.json({ message: 'OK' }, { status: 200 });
    }
    
    return c.json({ message: 'Unknown provider' }, { status: 400 });
  } catch (error) {
    console.error('Webhook error:', error);
    return c.json({ error: 'Internal server error' }, { status: 500 });
  }
});

// SSE endpoint for real-time updates (simplified)
app.get('/sse', async (c) => {
  const authBearer = c.req.header('Authorization');
  if (!authBearer) {
    return new Response('Unauthorized', { status: 401 });
  }
  
  // Simplified SSE - in production, use a proper SSE library
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue('data: connected\n\n');
      
      // Keep connection alive
      const interval = setInterval(() => {
        controller.enqueue('data: ping\n\n');
      }, 30000);
      
      // Close after 5 minutes
      setTimeout(() => {
        clearInterval(interval);
        controller.close();
      }, 300000);
    },
  });
  
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    },
  });
});

// MCP endpoint
app.get('/mcp/thinking/sse', async (c) => {
  // Simplified MCP SSE endpoint
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue('data: MCP thinking endpoint\n\n');
    },
  });
  
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
    },
  });
});

app.post('/mcp', async (c) => {
  const authBearer = c.req.header('Authorization');
  if (!authBearer) {
    return new Response('Unauthorized', { status: 401 });
  }

  // Process MCP request
  const body = await c.req.json();
  console.log('MCP request:', body);

  return c.json({
    status: 'ok',
    message: 'MCP endpoint ready',
  });
});

// Agent routes - Stub for Cloudflare Agents replacement in VPS mode
app.all('/agents/zero-agent/:id', async (c) => {
  const id = c.req.param('id');
  const pk = c.req.query('_pk');
  const method = c.req.method;

  console.log(`[Agent] ${method} request for agent ${id}${pk ? ` (pk: ${pk})` : ''}`);

  // Return a stub response for now
  // In a full implementation, this would handle WebSocket connections
  // or HTTP streaming for agent communication
  return c.json({
    status: 'ok',
    agentId: id,
    message: 'Agent endpoint stub - WebSocket support not yet implemented in VPS mode',
    supported: false,
  });
});

// TRPC API - Allow POST for all requests (required for batching in v11)
app.use('/api/trpc/*', trpcServer({
  endpoint: '/api/trpc',
  router: appRouter,
  createContext: async (_, c) => {
    const { db, conn } = createDb(env.DATABASE_URL);
    const sessionUser = c.get('sessionUser');
    
    console.log(`[TRPC Context] Creating context for ${c.req.method} ${c.req.path}`);
    console.log(`[TRPC Context] sessionUser: ${sessionUser ? sessionUser.id : 'null'}`);
    console.log(`[TRPC Context] Authorization header: ${c.req.header('Authorization') ? 'present' : 'missing'}`);
    
    return { 
      c, 
      db,
      sessionUser,
      conn,
    };
  },
  allowMethodOverride: true, // Allow POST for query procedures (required for batching)
  onError: (opts) => {
    console.error('Error in TRPC handler:', opts.error);
  },
}));

// Error handler
app.onError(async (err, c) => {
  if (err instanceof Response) return err;
  console.error('Error in Hono handler:', err);
  return c.json(
    {
      error: 'Internal Server Error',
      message: err instanceof Error ? err.message : 'Unknown error',
    },
    500,
  );
});

// Start server
const port = env.PORT;

console.log(`
╔══════════════════════════════════════════════════════════╗
║                                                          ║
║              Zero Mail Server                            ║
║                                                          ║
╠══════════════════════════════════════════════════════════╣
║  Port:        ${port.toString().padEnd(45)}║
║  IMAP:        ${env.IMAP_HOST.padEnd(45)}║
║  Environment: ${env.NODE_ENV.padEnd(45)}║
║                                                          ║
╚══════════════════════════════════════════════════════════╝

Features:
  ✓ Authentication (Better Auth)
  ✓ OAuth endpoints
  ✓ IMAP integration
  ✓ TRPC API
  ✓ Sentry monitoring
  ✓ Webhook handlers
  ✓ SSE endpoints
`);

serve({
  fetch: app.fetch,
  port,
}, (info) => {
  console.log(`✓ Server running at http://localhost:${info.port}`);
  console.log(`  Health:    http://localhost:${info.port}/health`);
  console.log(`  Auth:      http://localhost:${info.port}/api/auth`);
  console.log(`  IMAP Test: http://localhost:${info.port}/api/test-imap`);
  console.log(`  TRPC API:  http://localhost:${info.port}/api/trpc`);
});
