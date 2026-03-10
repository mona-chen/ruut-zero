import { ImapFlow } from 'imapflow';
import { getImapConfig } from '../../config/mailcow';
import type { ImapCredentials } from './types';

/**
 * Simple IMAP Connection Manager for Node.js environments
 * Creates a fresh connection for each operation (no reuse)
 * This is the simplest and most reliable approach for Node.js
 */
export class ImapConnectionManager {
  private credentials: ImapCredentials;

  constructor(credentials: ImapCredentials) {
    this.credentials = credentials;
  }

  /**
   * Execute an IMAP operation with a fresh connection
   * Automatically handles connect and cleanup
   */
  async execute<T>(
    operationName: string,
    fn: (client: ImapFlow) => Promise<T>
  ): Promise<T> {
    const client = this.createClient();
    
    try {
      console.log(`[IMAP:${operationName}] Connecting...`);
      await client.connect();
      console.log(`[IMAP:${operationName}] Connected`);
      
      const result = await fn(client);
      
      console.log(`[IMAP:${operationName}] Success`);
      return result;
    } catch (error) {
      console.error(`[IMAP:${operationName}] Error:`, (error as Error).message);
      throw error;
    } finally {
      // Always close the connection
      try {
        await client.close();
        console.log(`[IMAP:${operationName}] Connection closed`);
      } catch (closeErr) {
        // Ignore close errors
      }
    }
  }

  private createClient(): ImapFlow {
    const imapConfig = getImapConfig();
    
    return new ImapFlow({
      host: imapConfig.host,
      port: imapConfig.port,
      secure: imapConfig.tls,
      auth: {
        user: this.credentials.email,
        pass: this.credentials.password,
      },
      // Suppress verbose logging
      logger: {
        info: () => {},
        debug: () => {},
        warn: (...args: any[]) => console.warn('[IMAP]', ...args),
        error: (...args: any[]) => console.error('[IMAP]', ...args),
      },
      // Timeouts for fast server
      connectionTimeout: 30000,
      greetingTimeout: 30000,
      socketTimeout: 60000,
      tls: {
        rejectUnauthorized: true,
        servername: imapConfig.host,
      },
    });
  }
}