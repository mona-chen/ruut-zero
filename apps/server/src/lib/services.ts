import { env } from '../env';
import { Redis } from '@upstash/redis';
import IORedis from 'ioredis';
import { Resend } from 'resend';

export const resend = () =>
  env.RESEND_API_KEY
    ? new Resend(env.RESEND_API_KEY)
    : { emails: { send: async (...args: unknown[]) => console.log(args) } };

export const redis = () => {
  const redisUrl = env.REDIS_URL || '';
  const useDirectRedis = env.USE_DIRECT_REDIS === 'true' || redisUrl.startsWith('redis://') || redisUrl.startsWith('rediss://');

  if (useDirectRedis) {
    console.log('[Redis] Using direct Redis connection to:', redisUrl.replace(/:.*@/, ':****@'));
    return new IORedis(redisUrl, {
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
    });
  } else {
    console.log('[Redis] Using Upstash Redis client');
    return new Redis({ url: env.REDIS_URL, token: env.REDIS_TOKEN });
  }
};

// Unified cache interface that works with both IORedis and Upstash
export const cache = () => {
  const client = redis();
  
  return {
    get: async (key: string): Promise<string | null> => {
      const value = await client.get(key);
      return value as string | null;
    },
    set: async (key: string, value: string, ttl?: number): Promise<void> => {
      if (ttl) {
        // IORedis uses setex, Upstash uses { ex: ttl }
        if ('setex' in client) {
          await (client as any).setex(key, ttl, value);
        } else {
          await (client as any).set(key, value, { ex: ttl });
        }
      } else {
        await client.set(key, value);
      }
    },
    del: async (key: string): Promise<void> => {
      await client.del(key);
    },
  };
};

export const twilio = () => {
  // Return mock client if not configured
  if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_PHONE_NUMBER) {
    console.log('[Twilio] Not configured, using mock client');
    return {
      messages: {
        send: async (to: string, body: string) => {
          console.log(`[TWILIO:MOCK] Would send to ${to}: ${body}`);
        },
      },
    };
  }

  const send = async (to: string, body: string) => {
    const response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Basic ${btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`)}`,
        },
        body: new URLSearchParams({
          To: to,
          From: env.TWILIO_PHONE_NUMBER,
          Body: body,
        }),
      },
    );

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Failed to send OTP: ${error}`);
    }
  };

  return {
    messages: {
      send,
    },
  };
};
