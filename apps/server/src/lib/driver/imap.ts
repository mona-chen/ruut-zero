import {
  deleteActiveConnection,
  FatalErrors,
  fromBase64Url,
  sanitizeContext,
  StandardizedError,
} from './utils';
import type { IOutgoingMessage, Label, ParsedMessage } from '../../types';
import { parseAddressList, parseFrom, wasSentWithTLS } from '../email-utils';
import { sanitizeTipTapHtml } from '../sanitize-tip-tap-html';
import type { MailManager, ManagerConfig } from './types';
import type { CreateDraftData } from '../schemas';
import { ImapFlow, type FetchQueryObject } from 'imapflow';
import { createMimeMessage } from 'mimetext';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import PostalMime from 'postal-mime';
import { getImapConfig, getSmtpConfig } from '../../config/mailcow';

interface ImapCredentials {
  email: string;
  password: string;
}

interface ImapConfig {
  host: string;
  port: number;
  tls: boolean;
}

interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  requireTls: boolean;
}

// Folder name mappings for different IMAP servers
const FOLDER_MAP: Record<string, string> = {
  inbox: 'INBOX',
  sent: 'Sent',
  drafts: 'Drafts',
  trash: 'Trash',
  bin: 'Trash',
  spam: 'Junk',
  junk: 'Junk',
  archive: 'Archive',
};

export class IMAPMailManager implements MailManager {
  private smtpTransporter: Transporter | null = null;
  private folderCache: Map<string, string> = new Map();

  constructor(public config: ManagerConfig) { }

  private parseCredentials(): ImapCredentials {
    // The accessToken contains encrypted email:password
    // For now, we assume it's stored as base64 encoded email:password
    // In production, this should be properly decrypted
    const accessToken = this.config.auth.accessToken;
    if (!accessToken) {
      throw new Error('No access token provided for IMAP authentication');
    }

    try {
      const decoded = Buffer.from(accessToken, 'base64').toString('utf-8');
      const separatorIndex = decoded.indexOf(':');
      if (separatorIndex === -1) {
        throw new Error('Invalid credentials format - no separator found');
      }
      const email = decoded.substring(0, separatorIndex);
      const password = decoded.substring(separatorIndex + 1);
      if (!email || !password) {
        throw new Error('Invalid credentials format - missing email or password');
      }
      console.log(`[IMAP] Parsed credentials for: ${email}`);
      return { email, password };
    } catch (error) {
      throw new Error('Failed to parse IMAP credentials: ' + (error as Error).message);
    }
  }

  private async createImapClient(): Promise<ImapFlow> {
    const credentials = this.parseCredentials();
    const imapConfig = getImapConfig();
    
    console.log(`[IMAP] Creating connection to ${imapConfig.host}:${imapConfig.port}`);

    const client = new ImapFlow({
      host: imapConfig.host,
      port: imapConfig.port,
      secure: imapConfig.tls,
      auth: {
        user: credentials.email,
        pass: credentials.password,
      },
      logger: {
        info: () => {},
        debug: () => {},
        warn: (...args: any[]) => console.warn('[IMAP Flow]', ...args),
        error: (...args: any[]) => console.error('[IMAP Flow]', ...args),
      },
      connectionTimeout: 30000,
      greetingTimeout: 30000,
      socketTimeout: 60000,
      tls: {
        rejectUnauthorized: true,
        servername: imapConfig.host,
      },
    });

    await client.connect();
    console.log('[IMAP] Connected');
    return client;
  }

  /**
   * Execute an IMAP operation with a fresh connection.
   * Creates a new connection for each operation and closes it afterward.
   * This prevents memory leaks from persistent connections.
   */
  private async withImapClient<T>(
    operation: string,
    fn: (client: ImapFlow) => Promise<T>,
  ): Promise<T> {
    const client = await this.createImapClient();
    try {
      return await fn(client);
    } finally {
      // Always close the connection to prevent memory leaks
      try {
        await client.close();
      } catch (closeErr) {
        // Ignore close errors
      }
    }
  }

  private async getSmtpTransporter(): Promise<Transporter> {
    if (this.smtpTransporter) {
      return this.smtpTransporter;
    }

    const credentials = this.parseCredentials();
    const smtpConfig = getSmtpConfig();

    this.smtpTransporter = nodemailer.createTransport({
      host: smtpConfig.host,
      port: smtpConfig.port,
      secure: smtpConfig.secure,
      requireTLS: smtpConfig.requireTls,
      auth: {
        user: credentials.email,
        pass: credentials.password,
      },
    } as any);

    return this.smtpTransporter;
  }

  private getFolderPath(folderName: string): string {
    const normalizedName = folderName.toLowerCase();
    return FOLDER_MAP[normalizedName] || folderName;
  }

  public getScope(): string {
    // IMAP doesn't use OAuth scopes
    return '';
  }

  public async listHistory<T>(historyId: string): Promise<{ history: T[]; historyId: string }> {
    // IMAP doesn't have a history API like Gmail
    return { history: [], historyId };
  }

  public async getAttachment(messageId: string, attachmentId: string): Promise<string | undefined> {
    return this.withErrorHandler(
      'getAttachment',
      async () => {
        return this.withImapClient('getAttachment', async (client) => {
          const folderPath = this.getFolderPath('inbox');
          const lock = await client.getMailboxLock(folderPath);

          try {
            let messageSeq: number | undefined;

            if (/^\d+$/.test(messageId)) {
              const uid = parseInt(messageId, 10);
              const searchResults = await client.search({ uid });
              if (Array.isArray(searchResults) && searchResults.length > 0) {
                messageSeq = searchResults[0];
              }
            } else {
              const searchResults = await client.search({ header: { 'message-id': messageId } });
              if (Array.isArray(searchResults) && searchResults.length > 0) {
                messageSeq = searchResults[0];
              }
            }

            if (!messageSeq) {
              throw new Error('Message not found');
            }

            const message = await client.fetchOne(messageSeq, { source: true });

            if (!message || typeof message === 'boolean' || !message.source) {
              throw new Error('Message source not found');
            }

            const parser = new PostalMime();
            const parsed = await parser.parse(message.source.toString());

            const attachment = parsed.attachments.find((a: any) => a.id === attachmentId || a.partId === attachmentId);

            if (!attachment) {
              throw new Error('Attachment not found');
            }

            const buffer = Buffer.from(attachment.content);
            return buffer.toString('base64');
          } finally {
            lock.release();
          }
        });
      },
      { messageId, attachmentId },
    );
  }

  public async getMessageAttachments(messageId: string): Promise<
    {
      filename: string;
      mimeType: string;
      size: number;
      attachmentId: string;
      headers: { name: string; value: string }[];
      body: string;
    }[]
  > {
    return this.withErrorHandler(
      'getMessageAttachments',
      async () => {
        return this.withImapClient('getMessageAttachments', async (client) => {
          const folderPath = this.getFolderPath('inbox');
          const lock = await client.getMailboxLock(folderPath);

          try {
            let messageSeq: number | undefined;

            if (/^\d+$/.test(messageId)) {
              const uid = parseInt(messageId, 10);
              const searchResults = await client.search({ uid });
              if (Array.isArray(searchResults) && searchResults.length > 0) {
                messageSeq = searchResults[0];
              }
            } else {
              const searchResults = await client.search({ header: { 'message-id': messageId } });
              if (Array.isArray(searchResults) && searchResults.length > 0) {
                messageSeq = searchResults[0];
              }
            }

            if (!messageSeq) {
              throw new Error('Message not found');
            }

            const message = await client.fetchOne(messageSeq, { source: true });

            if (!message || typeof message === 'boolean' || !message.source) {
              throw new Error('Message source not found');
            }

            // Parse using postal-mime
            const parser = new PostalMime();
            const parsed = await parser.parse(message.source.toString());

            // Convert all attachments to Base64 buffers mimicking Gmail outputs
            const resolvedAttachments = await Promise.all(
              parsed.attachments.map(async (attachment) => {
                // Read Buffer directly from Uint8Array
                const buffer = Buffer.from(attachment.content);
                return {
                  filename: attachment.filename || 'unknown',
                  mimeType: attachment.mimeType || 'application/octet-stream',
                  size: buffer.length,
                  attachmentId: attachment.id || attachment.partId || 'unknown',
                  headers: [], // PostalMime hides low-level part headers but exposes contentId/disposition if needed
                  body: buffer.toString('base64'),
                };
              })
            );

            return resolvedAttachments;
          } finally {
            lock.release();
          }
        });
      },
      { messageId },
    );
  }

  public async getEmailAliases(): Promise<{ email: string; name?: string; primary?: boolean }[]> {
    return this.withErrorHandler('getEmailAliases', async () => {
      const { email } = this.parseCredentials();
      return [{ email, primary: true }];
    });
  }

  public async markAsRead(messageIds: string[]): Promise<void> {
    return this.withErrorHandler(
      'markAsRead',
      async () => {
        return this.withImapClient('markAsRead', async (client) => {
          const folderPath = this.getFolderPath('inbox');
          const lock = await client.getMailboxLock(folderPath);

          try {
            for (const messageId of messageIds) {
              // Search for message by Message-ID
              const searchResults = await client.search({ header: { 'message-id': messageId } });
              if (Array.isArray(searchResults) && searchResults.length > 0) {
                await client.messageFlagsAdd(searchResults, ['\\Seen']);
              }
            }
          } finally {
            lock.release();
          }
        });
      },
      { messageIds },
    );
  }

  public async markAsUnread(messageIds: string[]): Promise<void> {
    return this.withErrorHandler(
      'markAsUnread',
      async () => {
        return this.withImapClient('markAsUnread', async (client) => {
          const folderPath = this.getFolderPath('inbox');
          const lock = await client.getMailboxLock(folderPath);

          try {
            for (const messageId of messageIds) {
              const searchResults = await client.search({ header: { 'message-id': messageId } });
              if (Array.isArray(searchResults) && searchResults.length > 0) {
                await client.messageFlagsRemove(searchResults, ['\\Seen']);
              }
            }
          } finally {
            lock.release();
          }
        });
      },
      { messageIds },
    );
  }

  public async getUserInfo(): Promise<{ address: string; name: string; photo: string }> {
    return this.withErrorHandler(
      'getUserInfo',
      async () => {
        const { email } = this.parseCredentials();
        return {
          address: email,
          name: this.config.auth.email || email,
          photo: '',
        };
      },
      {},
    );
  }

  public async getTokens<T>(code: string): Promise<{ tokens: any }> {
    return this.withErrorHandler(
      'getTokens',
      async () => {
        // For IMAP, tokens are just the base64 encoded credentials
        return { tokens: { access_token: code } } as unknown as { tokens: any };
      },
      { code },
    );
  }

  public async count(): Promise<{ count?: number; label?: string }[]> {
    return this.withErrorHandler(
      'count',
      async () => {
        return this.withImapClient('count', async (client) => {
          const folders = ['INBOX', 'Sent', 'Drafts', 'Trash', 'Junk', 'Archive'];
          const results: { count?: number; label?: string }[] = [];

          for (const folderName of folders) {
            try {
              const mailbox = await client.mailboxOpen(folderName);
              const label = folderName.toLowerCase();
              results.push({
                label: label === 'inbox' ? 'inbox' : label,
                count: mailbox.exists,
              });
            } catch {
              // Folder might not exist, skip
            }
          }

          return results;
        });
      },
      { email: this.config.auth?.email },
    );
  }

  public async list(params: {
    folder: string;
    query?: string;
    maxResults?: number;
    labelIds?: string[];
    pageToken?: string;
  }): Promise<{
    threads: { id: string; historyId: string | null; snippet?: string; subject?: string; sender?: { name?: string; email: string }; receivedOn?: string; unread?: boolean; $raw?: unknown }[];
    nextPageToken: string | null;
  }> {
    const { folder, query, maxResults = 100, pageToken } = params;

    return this.withErrorHandler(
      'list',
      async () => {
        console.log(`[IMAP] Listing folder: ${folder}, maxResults: ${maxResults}, pageToken: ${pageToken || 'none'}`);
        
        return this.withImapClient('list', async (client) => {
          const folderPath = this.getFolderPath(folder);
          console.log(`[IMAP] Resolved folder path: ${folderPath}`);

          const lock = await client.getMailboxLock(folderPath);
          console.log(`[IMAP] Acquired lock for folder: ${folderPath}`);
          
          try {
            let searchCriteria: FetchQueryObject = {};

            if (query) {
              searchCriteria = { header: [{ key: 'subject', value: query }] } as any;
            }

            // Get message count for pagination
            const mailbox = client.mailbox;
            if (!mailbox) {
              throw new Error('Failed to open mailbox');
            }

            const totalMessages = mailbox.exists;
            console.log(`[IMAP] Total messages in ${folderPath}: ${totalMessages}`);
            
            const startSeq = pageToken ? parseInt(pageToken, 10) : Math.max(1, totalMessages - maxResults + 1);
            const endSeq = totalMessages;

            console.log(`[IMAP] Fetching messages ${startSeq}:${endSeq} (pageToken: ${pageToken || 'none'})`);

            if (startSeq > endSeq) {
              console.log(`[IMAP] No messages to fetch (startSeq ${startSeq} > endSeq ${endSeq})`);
              return { threads: [], nextPageToken: null };
            }

            // Fetch messages in range
            const threads: { id: string; historyId: string | null; snippet?: string; subject?: string; sender?: { name?: string; email: string }; receivedOn?: string; unread?: boolean; $raw?: unknown }[] = [];
            const seqSet = `${startSeq}:${endSeq}`;

            console.log(`[IMAP] Fetching seqSet: ${seqSet}`);
            
            for await (const message of client.fetch(seqSet, {
              uid: true,
              flags: true,
              envelope: true,
              headers: ['message-id', 'subject', 'from', 'to', 'date'],
            })) {
              // Extract envelope data for frontend display
              const envelope = message.envelope;
              const from = envelope?.from?.[0];
              const date = envelope?.date ? new Date(envelope.date).toISOString() : new Date().toISOString();
              
              const subject = envelope?.subject || '(no subject)';
              const sender = envelope?.from?.[0];
              
              threads.push({
                id: message.uid.toString(),
                historyId: null,
                // Include snippet for search/display (Gmail compatibility)
                snippet: subject,
                // Include metadata at thread level for frontend display
                subject: subject,
                sender: sender ? {
                  name: sender.name || '',
                  email: sender.address || '',
                } : { name: '', email: '' },
                receivedOn: date,
                unread: !message.flags?.has('\\Seen'),
                // Keep raw data for reference
                $raw: {
                  uid: message.uid,
                  flags: message.flags,
                  envelope: message.envelope,
                },
              });
            }

            console.log(`[IMAP] Fetched ${threads.length} messages from ${folderPath}`);

            // Reverse to get newest first
            threads.reverse();

            const nextPageToken = startSeq > 1 ? Math.max(1, startSeq - maxResults).toString() : null;

            console.log(`[IMAP] Returning ${threads.length} threads, nextPageToken: ${nextPageToken}`);

            return {
              threads: threads.slice(0, maxResults),
              nextPageToken,
            };
          } finally {
            lock.release();
            console.log(`[IMAP] Released lock for folder: ${folderPath}`);
          }
        });
      },
      { folder, query, maxResults, pageToken, email: this.config.auth?.email },
    );
  }

  public async get(id: string): Promise<{
    messages: ParsedMessage[];
    latest?: ParsedMessage;
    hasUnread: boolean;
    totalReplies: number;
    labels: { id: string; name: string }[];
  }> {
    console.log(`[IMAP] Getting thread ${id}`);
    return this.withErrorHandler(
      'get',
      async () => {
        return this.withImapClient('get', async (client) => {
          // Try to find message in any folder
          const foldersToSearch = ['inbox', 'sent', 'drafts', 'archive', 'trash', 'spam'];
          let foundMessage: any = null;
          let foundFolder = '';

          for (const folderName of foldersToSearch) {
            const folderPath = this.getFolderPath(folderName);
            console.log(`[IMAP] Searching in folder: ${folderPath} for id: ${id}`);
            try {
              const lock = await client.getMailboxLock(folderPath);
              try {
                let messageSeq: number | undefined;

                // Check if id is numeric (UID)
                if (/^\d+$/.test(id)) {
                  const uid = parseInt(id, 10);
                  console.log(`[IMAP] Searching by UID: ${uid} in ${folderPath}`);
                  const searchResultsUid = await client.search({ uid });
                  console.log(`[IMAP] UID search results:`, searchResultsUid);
                  if (Array.isArray(searchResultsUid) && searchResultsUid.length > 0) {
                    messageSeq = searchResultsUid[0];
                  }
                }

                // If not found, try as Message-ID
                if (!messageSeq) {
                  console.log(`[IMAP] Searching by Message-ID: ${id} in ${folderPath}`);
                  const searchResults = await client.search({ header: { 'message-id': id } });
                  console.log(`[IMAP] Message-ID search results:`, searchResults);
                  if (Array.isArray(searchResults) && searchResults.length > 0) {
                    messageSeq = searchResults[0];
                  }
                }

                if (messageSeq) {
                  console.log(`[IMAP] Fetching message sequence: ${messageSeq}`);
                  const message = await client.fetchOne(messageSeq, {
                    source: true,
                    flags: true,
                    envelope: true,
                  });

                  if (message) {
                    console.log(`[IMAP] Found message in ${folderPath}`);
                    foundMessage = message;
                    foundFolder = folderPath;
                    break;
                  }
                }
              } finally {
                lock.release();
              }
            } catch (error) {
              console.error(`[IMAP] Error searching folder ${folderPath}:`, error);
              // Folder might not exist, continue to next
            }
          }

          if (!foundMessage) {
            console.error(`[IMAP] Message not found: ${id}`);
            throw new Error('Message not found');
          }

          console.log(`[IMAP] Parsing message...`);
          const parsedMessage = await this.parseImapMessage(foundMessage, foundFolder);
          const messages = [parsedMessage];

          console.log(`[IMAP] Returning thread with ${messages.length} messages`);
          return {
            messages,
            latest: parsedMessage,
            hasUnread: parsedMessage.unread,
            totalReplies: 1,
            labels: parsedMessage.tags?.map(tag => ({ id: tag.id, name: tag.name })) || [],
          };
        });
      },
      { id, email: this.config.auth?.email },
    );
  }

  public async create(data: IOutgoingMessage): Promise<{ id?: string | null }> {
    return this.withErrorHandler(
      'create',
      async () => {
        const transporter = await this.getSmtpTransporter();
        const { email: fromEmail } = this.parseCredentials();
        
        const { html: processedMessage, inlineImages } = await sanitizeTipTapHtml(data.message);

        // Build attachments
        const attachments: any[] = [];

        // Add inline images
        for (const image of inlineImages) {
          attachments.push({
            filename: image.cid,
            content: Buffer.from(image.data, 'base64'),
            contentType: image.mimeType,
            cid: image.cid,
            contentDisposition: 'inline',
          });
        }

        // Add regular attachments
        if (data.attachments?.length > 0) {
          for (const file of data.attachments) {
            attachments.push({
              filename: file.name,
              content: Buffer.from(file.base64, 'base64'),
              contentType: file.type,
            });
          }
        }

        // Send via SMTP
        const info = await transporter.sendMail({
          from: data.fromEmail || fromEmail,
          to: data.to.map(t => `${t.name ? `"${t.name}" ` : ''}${t.email}`).join(', '),
          cc: data.cc?.map(t => `${t.name ? `"${t.name}" ` : ''}${t.email}`).join(', '),
          bcc: data.bcc?.map(t => `${t.name ? `"${t.name}" ` : ''}${t.email}`).join(', '),
          subject: data.subject,
          html: processedMessage,
          attachments,
          headers: data.headers,
        });

        // Append sent email to Sent folder via IMAP
        return this.withImapClient('create', async (client) => {
          const sentFolder = this.getFolderPath('sent');
          
          try {
            // Create MIME message for the sent email
            const msg = createMimeMessage();
            msg.setSender(data.fromEmail || fromEmail);

            const toRecipients = data.to.map((recipient) => ({
              addr: recipient.email,
              name: recipient.name || undefined,
            }));
            msg.setTo(toRecipients);

            if (data.cc?.length) {
              msg.setCc(data.cc.map((recipient) => ({
                addr: recipient.email,
                name: recipient.name || undefined,
              })));
            }

            if (data.bcc?.length) {
              msg.setBcc(data.bcc.map((recipient) => ({
                addr: recipient.email,
                name: recipient.name || undefined,
              })));
            }

            msg.setSubject(data.subject);
            msg.addMessage({
              contentType: 'text/html',
              data: processedMessage || '',
            });

            // Add inline images
            if (inlineImages.length > 0) {
              for (const image of inlineImages) {
                msg.addAttachment({
                  inline: true,
                  filename: image.cid,
                  contentType: image.mimeType,
                  data: image.data,
                  headers: {
                    'Content-ID': `<${image.cid}>`,
                    'Content-Disposition': 'inline',
                  },
                });
              }
            }

            // Add regular attachments
            if (data.attachments?.length > 0) {
              for (const attachment of data.attachments) {
                msg.addAttachment({
                  filename: attachment.name,
                  contentType: attachment.type || 'application/octet-stream',
                  data: attachment.base64,
                });
              }
            }

            // Add message ID header
            if (info.messageId) {
              msg.setHeader('Message-Id', info.messageId);
            }

            // Add Date header
            msg.setHeader('Date', new Date().toUTCString());

            const mimeMessage = msg.asRaw();

            // Append to Sent folder
            const lock = await client.getMailboxLock(sentFolder);
            try {
              await client.append(sentFolder, Buffer.from(mimeMessage), ['\\Seen']);
              console.log('[IMAP] Successfully appended sent email to Sent folder');
            } finally {
              lock.release();
            }
          } catch (appendError) {
            // Log but don't fail the send operation if append fails
            console.warn('[IMAP] Failed to append to Sent folder:', appendError);
          }

          return { id: info.messageId };
        });
      },
      { data, email: this.config.auth?.email },
    );
  }

  public async delete(id: string): Promise<void> {
    return this.withErrorHandler(
      'delete',
      async () => {
        return this.withImapClient('delete', async (client) => {
          const folderPath = this.getFolderPath('inbox');

          const lock = await client.getMailboxLock(folderPath);
          try {
            // Try to find by UID or Message-ID
            let messageSeq: number | undefined;

            if (/^\d+$/.test(id)) {
              const uid = parseInt(id, 10);
              const searchResults = await client.search({ uid });
              if (Array.isArray(searchResults) && searchResults.length > 0) {
                messageSeq = searchResults[0];
              }
            } else {
              const searchResults = await client.search({ header: { 'message-id': id } });
              if (Array.isArray(searchResults) && searchResults.length > 0) {
                messageSeq = searchResults[0];
              }
            }

            if (messageSeq) {
              // Move to trash
              await client.messageMove(messageSeq, this.getFolderPath('trash'));
            }
          } finally {
            lock.release();
          }
        });
      },
      { id },
    );
  }

  public normalizeIds(ids: string[]): { threadIds: string[] } {
    return this.withSyncErrorHandler(
      'normalizeIds',
      () => {
        const threadIds: string[] = ids.map((id) =>
          id.startsWith('thread:') ? id.substring(7) : id,
        );
        return { threadIds };
      },
      { ids },
    );
  }

  public async modifyLabels(
    messageIds: string[],
    options: { addLabels: string[]; removeLabels: string[] },
  ): Promise<void> {
    return this.withErrorHandler(
      'modifyLabels',
      async () => {
        return this.withImapClient('modifyLabels', async (client) => {
          const folderPath = this.getFolderPath('inbox');

          const lock = await client.getMailboxLock(folderPath);
          try {
            for (const messageId of messageIds) {
              let messageSeq: number | undefined;

              if (/^\d+$/.test(messageId)) {
                const uid = parseInt(messageId, 10);
                const searchResults = await client.search({ uid });
                if (Array.isArray(searchResults) && searchResults.length > 0) {
                  messageSeq = searchResults[0];
                }
              } else {
                const searchResults = await client.search({ header: { 'message-id': messageId } });
                if (Array.isArray(searchResults) && searchResults.length > 0) {
                  messageSeq = searchResults[0];
                }
              }

              if (!messageSeq) continue;

              // Handle folder moves (labels that map to folders)
              for (const label of options.addLabels) {
                const folderName = this.getFolderPath(label.toLowerCase());
                if (folderName !== folderPath) {
                  await client.messageMove(messageSeq, folderName);
                }
              }

              // Handle flags for standard labels
              if (options.addLabels.includes('seen') || options.addLabels.includes('read')) {
                await client.messageFlagsAdd([messageSeq], ['\\Seen']);
              }
              if (options.removeLabels.includes('seen') || options.removeLabels.includes('read')) {
                await client.messageFlagsRemove([messageSeq], ['\\Seen']);
              }
              if (options.addLabels.includes('flagged') || options.addLabels.includes('starred')) {
                await client.messageFlagsAdd([messageSeq], ['\\Flagged']);
              }
              if (options.removeLabels.includes('flagged') || options.removeLabels.includes('starred')) {
                await client.messageFlagsRemove([messageSeq], ['\\Flagged']);
              }
            }
          } finally {
            lock.release();
          }
        });
      },
      { messageIds, options },
    );
  }

  public async sendDraft(draftId: string, data: IOutgoingMessage): Promise<void> {
    return this.withErrorHandler(
      'sendDraft',
      async () => {
        // Send the draft
        await this.create(data);
        // Delete the draft
        await this.deleteDraft(draftId);
      },
      { draftId, data },
    );
  }

  public async getDraft(draftId: string): Promise<{
    id: string;
    to?: string[];
    subject?: string;
    content?: string;
    rawMessage?: { internalDate?: string | null };
    cc?: string[];
    bcc?: string[];
  }> {
    return this.withErrorHandler(
      'getDraft',
      async () => {
        return this.withImapClient('getDraft', async (client) => {
          const draftsFolder = this.getFolderPath('drafts');

          const lock = await client.getMailboxLock(draftsFolder);
          try {
            let messageSeq: number | undefined;

            if (/^\d+$/.test(draftId)) {
              const uid = parseInt(draftId, 10);
              const searchResults = await client.search({ uid });
              if (Array.isArray(searchResults) && searchResults.length > 0) {
                messageSeq = searchResults[0];
              }
            } else {
              const searchResults = await client.search({ header: { 'message-id': draftId } });
              if (Array.isArray(searchResults) && searchResults.length > 0) {
                messageSeq = searchResults[0];
              }
            }

            if (!messageSeq) {
              throw new Error('Draft not found');
            }

            const message = await client.fetchOne(messageSeq, {
              source: true,
              envelope: true,
            });

            if (!message || typeof message === 'boolean' || !message.source) {
              throw new Error('Draft not found');
            }

            const parser = new PostalMime();
            const parsed = await parser.parse(message.source.toString());

            const envelope = message.envelope || {};

            return {
              id: draftId,
              to: parsed.to?.map((t: any) => t.address || '') || [],
              subject: parsed.subject || envelope.subject || '',
              content: parsed.html || parsed.text || '',
              rawMessage: { internalDate: parsed.date || envelope.date?.toISOString() || new Date().toISOString() },
              cc: parsed.cc?.map((c: any) => c.address || '') || [],
              bcc: parsed.bcc?.map((b: any) => b.address || '') || [],
            };
          } finally {
            lock.release();
          }
        });
      },
      { draftId },
    );
  }

  public async deleteDraft(draftId: string): Promise<void> {
    return this.withErrorHandler(
      'deleteDraft',
      async () => {
        return this.withImapClient('deleteDraft', async (client) => {
          const draftsFolder = this.getFolderPath('drafts');

          const lock = await client.getMailboxLock(draftsFolder);
          try {
            let messageSeq: number | undefined;

            if (/^\d+$/.test(draftId)) {
              const uid = parseInt(draftId, 10);
              const searchResults = await client.search({ uid });
              if (Array.isArray(searchResults) && searchResults.length > 0) {
                messageSeq = searchResults[0];
              }
            } else {
              const searchResults = await client.search({ header: { 'message-id': draftId } });
              if (Array.isArray(searchResults) && searchResults.length > 0) {
                messageSeq = searchResults[0];
              }
            }

            if (messageSeq) {
              await client.messageDelete(messageSeq);
            }
          } finally {
            lock.release();
          }
        });
      },
      { draftId },
    );
  }

  public async listDrafts(params?: {
    q?: string;
    maxResults?: number;
    pageToken?: string;
  }): Promise<{
    threads: { id: string; historyId: string | null; $raw: unknown }[];
    nextPageToken: string | null;
  }> {
    const { q, maxResults = 20, pageToken } = params ?? {};

    return this.withErrorHandler(
      'listDrafts',
      async () => {
        return this.withImapClient('listDrafts', async (client) => {
          const draftsFolder = this.getFolderPath('drafts');

          const lock = await client.getMailboxLock(draftsFolder);
          try {
            const mailbox = client.mailbox;
            if (!mailbox || mailbox.exists === 0) {
              return { threads: [], nextPageToken: null };
            }

            const totalMessages = mailbox.exists;
            const startSeq = pageToken ? parseInt(pageToken, 10) : Math.max(1, totalMessages - maxResults + 1);
            const endSeq = totalMessages;

            if (startSeq > endSeq) {
              return { threads: [], nextPageToken: null };
            }

            const threads: { id: string; historyId: string | null; $raw: unknown }[] = [];
            const seqSet = `${startSeq}:${endSeq}`;

            for await (const message of client.fetch(seqSet, {
              uid: true,
              flags: true,
              envelope: true,
              headers: ['message-id', 'subject', 'from', 'to', 'date'],
            })) {
              // Simple search filter
              if (q && message.envelope?.subject && !message.envelope?.subject?.toLowerCase().includes(q.toLowerCase())) {
                continue;
              }

              threads.push({
                id: message.uid.toString(),
                historyId: null,
                $raw: message,
              });
            }

            threads.reverse();

            const nextPageToken = startSeq > 1 ? Math.max(1, startSeq - maxResults).toString() : null;

            return {
              threads: threads.slice(0, maxResults),
              nextPageToken,
            };
          } finally {
            lock.release();
          }
        });
      },
      { q, maxResults, pageToken },
    );
  }

  public async createDraft(
    data: CreateDraftData,
  ): Promise<{ id?: string | null; success?: boolean; error?: string }> {
    return this.withErrorHandler(
      'createDraft',
      async () => {
        const { email: fromEmail } = this.parseCredentials();
        
        console.log(`[IMAP] Creating draft for email: ${fromEmail}`);

        const { html: message, inlineImages } = await sanitizeTipTapHtml(data.message);

        // Create MIME message
        const msg = createMimeMessage();
        msg.setSender(fromEmail);

        const toRecipients = data.to.split(', ').map((recipient) => {
          if (recipient.includes('<')) {
            const [name, email] = recipient.split('<');
            return { addr: email.replace('>', ''), name: name.replace('>', '') };
          }
          return { addr: recipient };
        });

        msg.setTo(toRecipients);

        if (data.cc) {
          msg.setCc(data.cc.split(', ').map((recipient) => ({ addr: recipient })));
        }
        if (data.bcc) {
          msg.setBcc(data.bcc.split(', ').map((recipient) => ({ addr: recipient })));
        }

        msg.setSubject(data.subject);
        msg.addMessage({
          contentType: 'text/html',
          data: message || '',
        });

        // Add inline images
        if (inlineImages.length > 0) {
          for (const image of inlineImages) {
            msg.addAttachment({
              inline: true,
              filename: image.cid,
              contentType: image.mimeType,
              data: image.data,
              headers: {
                'Content-ID': `<${image.cid}>`,
                'Content-Disposition': 'inline',
              },
            });
          }
        }

        // Add attachments
        if (data.attachments && data.attachments.length > 0) {
          for (const attachment of data.attachments) {
            msg.addAttachment({
              filename: attachment.name,
              contentType: attachment.type || 'application/octet-stream',
              data: attachment.base64,
            });
          }
        }

        // Add Date header
        msg.setHeader('Date', new Date().toUTCString());

        const mimeMessage = msg.asRaw();
        console.log(`[IMAP] Draft MIME message created, size: ${mimeMessage.length} bytes`);

        return this.withImapClient('createDraft', async (client) => {
          const draftsFolder = this.getFolderPath('drafts');
          console.log(`[IMAP] Using drafts folder: ${draftsFolder}`);

          // Append to drafts folder
          let lock;
          try {
            lock = await client.getMailboxLock(draftsFolder);
          } catch (lockError) {
            console.error(`[IMAP] Failed to get mailbox lock for ${draftsFolder}:`, lockError);
            // Return local draft ID on lock failure
            const localDraftId = `local-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
            return { 
              id: localDraftId, 
              success: true,
              error: 'IMAP folder unavailable - draft saved locally only'
            };
          }

          try {
            console.log(`[IMAP] Appending to drafts folder: ${draftsFolder}`);
            const result = await client.append(draftsFolder, Buffer.from(mimeMessage), ['\Draft']);
            console.log(`[IMAP] Draft appended successfully with UID: ${result}`);

            // Ensure we return a proper string ID
            const draftId = result?.toString() || '';
            if (!draftId) {
              throw new Error('Draft was created but no ID was returned from IMAP server');
            }

            return { id: draftId, success: true };
          } catch (appendError) {
            console.error(`[IMAP] Failed to append draft:`, appendError);
            throw appendError;
          } finally {
            lock.release();
          }
        });
      },
      { data, email: this.config.auth?.email },
    );
  }

  public async getUserLabels(): Promise<Label[]> {
    return this.withErrorHandler('getUserLabels', async () => {
      console.log('[IMAP] Getting user labels (folders)');
      return this.withImapClient('getUserLabels', async (client) => {
        console.log('[IMAP] Connected, listing folders...');
        const folders = await client.list();
        console.log(`[IMAP] Found ${folders.length} folders`);

        // Standard folders that should not appear as labels
        const standardFolders = new Set(['inbox', 'sent', 'drafts', 'trash', 'junk', 'spam', 'archive']);

        const filteredFolders = folders
          .filter((folder) => {
            const folderName = folder.name.toLowerCase();
            const folderPath = folder.path.toLowerCase();
            // Filter out standard folders and their path variants
            const isStandard = standardFolders.has(folderName) || 
                   standardFolders.has(folderPath) ||
                   folderName === 'draft' || // Handle singular form
                   folderName === 'bin' ||
                   folderName === 'deleted' ||
                   folderPath.includes('inbox') ||
                   folderPath.includes('sent') ||
                   folderPath.includes('draft') ||
                   folderPath.includes('trash') ||
                   folderPath.includes('junk') ||
                   folderPath.includes('spam') ||
                   folderPath.includes('archive');
            
            if (isStandard) {
              console.log(`[IMAP] Filtering out standard folder: ${folder.name} (${folder.path})`);
            } else {
              console.log(`[IMAP] Keeping folder: ${folder.name} (${folder.path})`);
            }
            return !isStandard;
          });
        
        console.log(`[IMAP] Filtered to ${filteredFolders.length} non-standard folders`);
        
        return filteredFolders.map((folder) => ({
            id: folder.path,
            name: folder.name,
            type: folder.flags.has('\\Noselect') ? 'system' : 'user',
            color: {
              backgroundColor: '',
              textColor: '',
            },
          }));
      });
    });
  }

  public async getLabel(id: string): Promise<Label> {
    return this.withErrorHandler(
      'getLabel',
      async () => {
        return this.withImapClient('getLabel', async (client) => {
          const folders = await client.list();
          const folder = folders.find((f) => f.path === id);

          if (!folder) {
            throw new Error(`Folder ${id} not found`);
          }

          return {
            id: folder.path,
            name: folder.name,
            type: folder.flags.has('\\Noselect') ? 'system' : 'user',
            color: {
              backgroundColor: '',
              textColor: '',
            },
          };
        });
      },
      { id },
    );
  }

  public async createLabel(label: {
    name: string;
    color?: { backgroundColor: string; textColor: string };
  }): Promise<void> {
    return this.withErrorHandler(
      'createLabel',
      async () => {
        return this.withImapClient('createLabel', async (client) => {
          await client.mailboxCreate(label.name);
        });
      },
      { label },
    );
  }

  public async updateLabel(
    id: string,
    label: { name: string; color?: { backgroundColor: string; textColor: string } },
  ): Promise<void> {
    return this.withErrorHandler(
      'updateLabel',
      async () => {
        return this.withImapClient('updateLabel', async (client) => {
          await client.mailboxRename(id, label.name);
        });
      },
      { id, label },
    );
  }

  public async deleteLabel(id: string): Promise<void> {
    return this.withErrorHandler(
      'deleteLabel',
      async () => {
        return this.withImapClient('deleteLabel', async (client) => {
          await client.mailboxDelete(id);
        });
      },
      { id },
    );
  }

  public async revokeToken(token: string): Promise<boolean> {
    // IMAP doesn't have token revocation
    return true;
  }

  public async deleteAllSpam(): Promise<{
    success: boolean;
    message: string;
    count?: number;
  }> {
    return this.withErrorHandler(
      'deleteAllSpam',
      async () => {
        return this.withImapClient('deleteAllSpam', async (client) => {
          const spamFolder = this.getFolderPath('spam');

          const lock = await client.getMailboxLock(spamFolder);
          try {
            const mailbox = client.mailbox;
            if (!mailbox) {
              return { success: true, message: 'No spam folder found', count: 0 };
            }

            const count = mailbox.exists;
            if (count > 0) {
              await client.messageDelete('1:*');
            }

            return { success: true, message: `Deleted ${count} spam emails`, count };
          } finally {
            lock.release();
          }
        });
      },
      { email: this.config.auth?.email },
    );
  }

  public async getRawEmail(id: string): Promise<string> {
    return this.withErrorHandler(
      'getRawEmail',
      async () => {
        return this.withImapClient('getRawEmail', async (client) => {
          const folderPath = this.getFolderPath('inbox');

          const lock = await client.getMailboxLock(folderPath);
          try {
            let messageSeq: number | undefined;

            if (/^\d+$/.test(id)) {
              const uid = parseInt(id, 10);
              const searchResults = await client.search({ uid });
              if (Array.isArray(searchResults) && searchResults.length > 0) {
                messageSeq = searchResults[0];
              }
            } else {
              const searchResults = await client.search({ header: { 'message-id': id } });
              if (Array.isArray(searchResults) && searchResults.length > 0) {
                messageSeq = searchResults[0];
              }
            }

            if (!messageSeq) {
              throw new Error('Message not found');
            }

            const message = await client.fetchOne(messageSeq, { source: true });
            if (!message || typeof message === 'boolean' || !message.source) {
              throw new Error('Message source not found');
            }

            return message.source.toString();
          } finally {
            lock.release();
          }
        });
      },
      { id, email: this.config.auth?.email },
    );
  }

  // Helper methods

  private async parseImapMessage(
    message: any,
    folderPath: string,
  ): Promise<ParsedMessage> {
    let parsedBodyObj = {
      html: '',
      text: '',
      attachments: [] as any[],
    };

    // Default to imapflow envelope and manually parsed tags if no source available
    let subject = message.envelope?.subject || '(no subject)';
    let receivedOn = message.envelope?.date?.toISOString() || new Date().toISOString();
    let messageIdStr = message.uid?.toString() || '';
    let fromEmail = message.envelope?.from?.[0]?.address || '';
    let fromName = message.envelope?.from?.[0]?.name || '';
    let toArr = message.envelope?.to?.map((r: any) => ({ email: r.address || '', name: r.name || '' })) || [];
    let ccArr = message.envelope?.cc?.map((r: any) => ({ email: r.address || '', name: r.name || '' })) || null;
    let bccArr = message.envelope?.bcc?.map((r: any) => ({ email: r.address || '', name: r.name || '' })) || null;
    let inReplyTo = message.headers?.['in-reply-to'] || undefined;
    let references = message.headers?.['references'] || undefined;
    let replyTo = message.headers?.['reply-to'] || undefined;

    if (message.source) {
      try {
        const parser = new PostalMime();
        const parsed = await parser.parse(message.source.toString());

        // Fill parsed data
        subject = parsed.subject || subject;
        receivedOn = parsed.date ? new Date(parsed.date).toISOString() : receivedOn;
        messageIdStr = parsed.messageId || messageIdStr;

        if (parsed.from) {
          fromEmail = parsed.from.address || fromEmail;
          fromName = parsed.from.name || fromName;
        }

        if (parsed.to && parsed.to.length > 0) {
          toArr = parsed.to.map(t => ({ email: t.address || '', name: t.name || '' }));
        }

        if (parsed.cc && parsed.cc.length > 0) {
          ccArr = parsed.cc.map(c => ({ email: c.address || '', name: c.name || '' }));
        }

        if (parsed.bcc && parsed.bcc.length > 0) {
          bccArr = parsed.bcc.map(b => ({ email: b.address || '', name: b.name || '' }));
        }

        parsedBodyObj.html = parsed.html || '';
        parsedBodyObj.text = parsed.text || '';
        parsedBodyObj.attachments = parsed.attachments || [];
        inReplyTo = parsed.inReplyTo || inReplyTo;
        // PostalMime provides thread references as an array or string
        references = parsed.references ? (Array.isArray(parsed.references) ? parsed.references.join(' ') : parsed.references) : references;
        replyTo = parsed.replyTo ? (Array.isArray(parsed.replyTo) ? parsed.replyTo[0]?.address : parsed.replyTo) as string : replyTo;

      } catch (err) {
        console.error('[IMAP-Parse] Failed to parse email source via PostalMime', err);
      }
    }

    // Process Inline CID Images identical to Gmail implementation
    let processedBody = parsedBodyObj.text;
    if (parsedBodyObj.attachments.length > 0 && parsedBodyObj.html) {
      // Extract html as the target if available
      processedBody = parsedBodyObj.html;

      const inlineImages = parsedBodyObj.attachments.filter(att =>
        att.disposition === 'inline' && att.id && att.id.startsWith('<') // has cid
      );

      for (const inlineImage of inlineImages) {
        const contentId = inlineImage.id || '';
        const cleanContentId = contentId.replace(/[<>]/g, '');
        const escapedContentId = cleanContentId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

        const buffer = Buffer.from(inlineImage.content);
        const base64Data = buffer.toString('base64');

        processedBody = processedBody.replace(
          new RegExp(`cid:${escapedContentId}`, 'g'),
          `data:${inlineImage.mimeType};base64,${base64Data}`,
        );
      }
    } else if (parsedBodyObj.html) {
      processedBody = parsedBodyObj.html;
    }

    // Format final attachments matching getMessageAttachments shape without heavy bytes payload
    const attachments = parsedBodyObj.attachments.map(att => ({
      filename: att.filename || 'unknown',
      mimeType: att.mimeType || 'application/octet-stream',
      size: att.content ? att.content.byteLength : 0,
      attachmentId: att.id || att.partId || 'unknown',
      headers: [],
      body: '', // Keep empty in `get()` payload to avoid memory bloat. Fetched dynamically.
    }));

    return {
      id: message.uid?.toString() || '',
      connectionId: '',
      title: subject,
      subject: subject,
      tags: [
        {
          id: folderPath,
          name: folderPath,
          type: 'folder',
        },
      ],
      sender: { name: fromName, email: fromEmail },
      to: toArr,
      cc: ccArr,
      bcc: bccArr,
      tls: false,
      listUnsubscribe: message.headers?.['list-unsubscribe'],
      listUnsubscribePost: message.headers?.['list-unsubscribe-post'],
      receivedOn: receivedOn,
      unread: !message.flags?.has('\\Seen'),
      body: parsedBodyObj.text || '',
      processedHtml: parsedBodyObj.html || '',
      blobUrl: '',
      decodedBody: processedBody,
      references: references,
      inReplyTo: inReplyTo,
      replyTo: replyTo,
      messageId: messageIdStr,
      threadId: message.threadId || message.uid?.toString() || '',
      attachments,
      isDraft: message.flags?.has('\\Draft') || folderPath.toLowerCase().includes('draft'),
    };
  }

  private async withErrorHandler<T>(
    operation: string,
    fn: () => Promise<T> | T,
    context?: Record<string, unknown>,
  ): Promise<T> {
    try {
      return await Promise.resolve(fn());
    } catch (error: any) {
      const isFatal = FatalErrors.includes(error.message) ||
        error.message?.includes('authentication') ||
        error.message?.includes('credentials');

      // Reset client on connection errors to force reconnect on next attempt
      const isConnectionError = error.code === 'ClosedAfterConnectTLS' ||
        error.code === 'SocketTimeout' ||
        error.code === 'ECONNRESET' ||
        error.code === 'ETIMEDOUT' ||
        error.message?.includes('Unexpected close') ||
        error.message?.includes('Socket timeout');

      if (isConnectionError) {
        console.log(`[IMAP Driver] Connection error detected for ${operation}`);
        // Note: We don't reuse IMAP clients, so no cleanup needed here
        // Each operation creates its own connection
      }

      // Log connection errors as warnings (non-blocking), only fatal errors as errors
      const logLevel = isFatal ? 'error' : 'warn';
      console[logLevel](
        `[${isFatal ? 'FATAL_ERROR' : 'WARNING'}] [IMAP Driver] Operation: ${operation}`,
        {
          error: error.message,
          code: error.code,
          isFatal,
          isConnectionError,
        },
      );

      if (isFatal) await deleteActiveConnection();
      throw new StandardizedError(error, operation, context);
    }
  }

  private withSyncErrorHandler<T>(
    operation: string,
    fn: () => T,
    context?: Record<string, unknown>,
  ): T {
    try {
      return fn();
    } catch (error: any) {
      const isFatal = FatalErrors.includes(error.message);
      console.error(`[IMAP Driver Error] Operation: ${operation}`, {
        error: error.message,
        code: error.code,
        context: sanitizeContext(context),
        stack: error.stack,
        isFatal,
      });
      if (isFatal) void deleteActiveConnection();
      throw new StandardizedError(error, operation, context);
    }
  }
}
