/**
 * Connection Sync Service
 * Syncs mailboxes from ruut_email API to Zero Mail connections
 */

import { ruutEmailService, type RuutMailbox } from '../services/ruut-email';
import { decryptCredentials, encodeImapCredentials } from './crypto';
import { connection } from '../db/schema';
import { eq } from 'drizzle-orm';
import logger from './logger';
import { getDb } from '../db';
import { env } from '../env';

// Get database instance
const db = getDb();

export interface SyncResult {
  created: number;
  updated: number;
  skipped: number;
  errors: string[];
}

/**
 * Sync mailboxes from ruut_email to Zero Mail connections
 * @param userId The Zero Mail user ID
 * @param ruutUserId The ruut_email user ID (usually the same as userId)
 * @returns Sync result
 */
export async function syncUserMailboxes(userId: string, ruutUserId: string): Promise<SyncResult> {
  const result: SyncResult = {
    created: 0,
    updated: 0,
    skipped: 0,
    errors: [],
  };

  try {
    // Check if ruut_email service is configured
    if (!ruutEmailService.isConfigured()) {
      logger.warn('[ConnectionSync] Ruut email service not configured, skipping sync');
      return result;
    }

    // Fetch mailboxes from ruut_email API
    const mailboxes = await ruutEmailService.getUserMailboxes(ruutUserId);

    if (!mailboxes || mailboxes.length === 0) {
      logger.info(`[ConnectionSync] No mailboxes found for user ${userId}`);
      return result;
    }

    logger.info(`[ConnectionSync] Found ${mailboxes.length} mailboxes for user ${userId}`);

    // Get existing connections for this user
    const existingConnections = await db.query.connection.findMany({
      where: eq(connection.userId, userId),
    });

    const existingMap = new Map(existingConnections.map((c) => [c.email, c]));

    // Process each mailbox
    for (const mailbox of mailboxes) {
      try {
        // Skip disabled mailboxes
        if (mailbox.enabled === false) {
          logger.info(`[ConnectionSync] Skipping disabled mailbox: ${mailbox.email}`);
          result.skipped++;
          continue;
        }

        const existing = existingMap.get(mailbox.email);

        if (existing) {
          // Update existing connection if needed
          if (existing.providerId !== 'mailcow' && existing.providerId !== 'imap') {
            // Skip non-IMAP connections (e.g., Gmail, Outlook)
            result.skipped++;
            continue;
          }

          // Update the connection to use mailcow provider
          await db
            .update(connection)
            .set({
              providerId: 'imap',
              name: mailbox.account_name,
              updatedAt: new Date(),
            })
            .where(eq(connection.id, existing.id));

          result.updated++;
          logger.info(`[ConnectionSync] Updated connection for ${mailbox.email}`);
        } else {
          // Create new connection
          // Note: We don't have the password here - user will need to provide it
          // or we'll need to use a different auth method
          const newConnection = await db
            .insert(connection)
            .values({
              id: crypto.randomUUID(),
              userId,
              email: mailbox.email,
              name: mailbox.account_name,
              picture: null,
              accessToken: null, // Will be set when user provides password
              refreshToken: null,
              scope: 'imap',
              providerId: 'imap',
              expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000), // 1 year
              createdAt: new Date(),
              updatedAt: new Date(),
            })
            .returning();

          result.created++;
          logger.info(`[ConnectionSync] Created connection for ${mailbox.email}`);

          // Fetch and store credentials for new connection
          try {
            const credentials = await ruutEmailService.getMailboxCredentials(mailbox.email, ruutUserId);

            if (credentials && env.SHARED_SECRET) {
              // Decrypt credentials
              const decrypted = decryptCredentials(
                credentials.password_encrypted,
                env.SHARED_SECRET,
              );

              // Encode for IMAP
              const imapCredentials = encodeImapCredentials(
                decrypted.email || mailbox.email,
                decrypted.password,
              );

              // Update connection with credentials
              await db
                .update(connection)
                .set({
                  accessToken: imapCredentials,
                  updatedAt: new Date(),
                })
                .where(eq(connection.id, newConnection[0].id));

              logger.info(`[ConnectionSync] Stored credentials for ${mailbox.email}`);
            } else {
              logger.warn(`[ConnectionSync] No credentials available for ${mailbox.email}`);
            }
          } catch (credError: any) {
            logger.error(
              `[ConnectionSync] Failed to store credentials for ${mailbox.email}:`,
              credError.message,
            );
            // Don't fail the sync - user can manually enter password later
          }
        }
      } catch (error: any) {
        const errorMsg = `Failed to sync mailbox ${mailbox.email}: ${error.message}`;
        logger.error(`[ConnectionSync] ${errorMsg}`);
        result.errors.push(errorMsg);
      }
    }

    logger.info(`[ConnectionSync] Sync complete for user ${userId}:`, {
      created: result.created,
      updated: result.updated,
      skipped: result.skipped,
      errors: result.errors.length,
    });

    return result;
  } catch (error: any) {
    logger.error(`[ConnectionSync] Sync failed for user ${userId}:`, error);
    result.errors.push(`Sync failed: ${error.message}`);
    return result;
  }
}

/**
 * Create or update a mailcow connection with credentials
 * @param userId Zero Mail user ID
 * @param email Mailbox email
 * @param password Mailbox password
 * @returns The connection ID
 */
export async function createMailcowConnection(
  userId: string,
  email: string,
  password: string,
  accountName?: string,
): Promise<string | null> {
  try {
    // Validate mailbox exists in ruut_email
    const isValid = await ruutEmailService.validateMailbox(email, userId);
    if (!isValid) {
      throw new Error('Mailbox not found or not accessible');
    }

    // Encode credentials using helper function for consistency
    const credentials = encodeImapCredentials(email, password);

    // Check if connection already exists
    const existing = await db.query.connection.findFirst({
      where: eq(connection.email, email),
    });

    if (existing) {
      // Update existing connection
      await db
        .update(connection)
        .set({
          accessToken: credentials,
          updatedAt: new Date(),
          expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
        })
        .where(eq(connection.id, existing.id));

      logger.info(`[ConnectionSync] Updated credentials for ${email}`);
      return existing.id;
    } else {
      // Create new connection
      const newConnection = await db
        .insert(connection)
        .values({
          id: crypto.randomUUID(),
          userId,
          email,
          name: accountName || email,
          picture: null,
          accessToken: credentials,
          refreshToken: null,
          scope: 'imap',
          providerId: 'imap',
          expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .returning();

      logger.info(`[ConnectionSync] Created new connection for ${email}`);
      return newConnection[0].id;
    }
  } catch (error: any) {
    logger.error(`[ConnectionSync] Failed to create connection for ${email}:`, error);
    throw error;
  }
}
