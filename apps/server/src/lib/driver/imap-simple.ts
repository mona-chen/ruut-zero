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

// Folder name mappings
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

/**
 * Simple IMAP Mail Manager for VPS/Node.js deployment
 * Creates fresh connections for each operation - reliable and simple
 */
export class IMAPMailManager implements MailManager {
  private smtpTransporter: Transporter | null = null;
  private config: ManagerConfig;

  constructor(config: ManagerConfig) {
    this.config = config;
  }

  private parseCredentials(): ImapCredentials {
    const accessToken = this.config.auth.accessToken;
    if (!accessToken) {
      throw new Error('No access token provided for IMAP authentication');
    }

    try {
      const decoded = Buffer.from(accessToken, 'base64').toString('utf-8');
      const separatorIndex = decoded.indexOf(':');
      if (separatorIndex === -1) {
        throw new Error('Invalid credentials format');
      }
      const email = decoded.substring(0, separatorIndex);
      const password = decoded.substring(separatorIndex + 1);
      if (!email || !password) {
        throw new Error('Invalid credentials format');
      }
      return { email, password };
    } catch (error) {
      throw new Error('Failed to parse IMAP credentials');
    }
  }

  /**
   * Execute IMAP operation with automatic connection management
   */
  private async withImapClient<T>(
    operation: string,
    fn: (client: ImapFlow) => Promise<T>
  ): Promise<T> {
    const credentials = this.parseCredentials();
    const imapConfig = getImapConfig();
    
    console.log(`[IMAP:${operation}] Connecting to ${imapConfig.host}:${imapConfig.port}`);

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
        warn: (...args: any[]) => console.warn('[IMAP]', ...args),
        error: (...args: any[]) => console.error('[IMAP]', ...args),
      },
      connectionTimeout: 30000,
      greetingTimeout: 30000,
      socketTimeout: 60000,
      tls: {
        rejectUnauthorized: true,
        servername: imapConfig.host,
      },
    });

    try {
      await client.connect();
      console.log(`[IMAP:${operation}] Connected`);
      
      const result = await fn(client);
      
      console.log(`[IMAP:${operation}] Success`);
      return result;
    } catch (error) {
      console.error(`[IMAP:${operation}] Error:`, (error as Error).message);
      throw error;
    } finally {
      try {
        await client.close();
        console.log(`[IMAP:${operation}] Connection closed`);
      } catch (closeErr) {
        // Ignore close errors
      }
    }
  }

  private getFolderPath(folderName: string): string {
    return FOLDER_MAP[folderName.toLowerCase()] || folderName;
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

  public getScope(): string {
    return '';
  }

  public async listHistory<T>(historyId: string): Promise<{ history: T[]; historyId: string }> {
    return { history: [], historyId };
  }

  public async list(params: {
    folder: string;
    query?: string;
    maxResults?: number;
    labelIds?: string[];
    pageToken?: string;
  }): Promise<{
    threads: { id: string; historyId: string | null; $raw?: unknown }[];
    nextPageToken: string | null;
  }> {
    const { folder, query, maxResults = 100, pageToken } = params;

    return this.withImapClient('list', async (client) => {
      const folderPath = this.getFolderPath(folder);
      const lock = await client.getMailboxLock(folderPath);
      
      try {
        const mailbox = client.mailbox;
        if (!mailbox) {
          return { threads: [], nextPageToken: null };
        }

        const totalMessages = mailbox.exists;
        const startSeq = pageToken ? parseInt(pageToken, 10) : Math.max(1, totalMessages - maxResults + 1);
        const endSeq = totalMessages;

        if (startSeq > endSeq) {
          return { threads: [], nextPageToken: null };
        }

        const threads: { id: string; historyId: string | null; $raw?: unknown }[] = [];
        const seqSet = `${startSeq}:${endSeq}`;

        for await (const message of client.fetch(seqSet, {
          uid: true,
          flags: true,
          envelope: true,
          headers: ['message-id', 'subject', 'from', 'to', 'date'],
        })) {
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
  }

  public async get(id: string): Promise<{
    messages: ParsedMessage[];
    latest?: ParsedMessage;
    hasUnread: boolean;
    totalReplies: number;
    labels: { id: string; name: string }[];
  }> {
    return this.withImapClient('get', async (client) => {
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

        const message = await client.fetchOne(messageSeq, {
          source: true,
          flags: true,
          envelope: true,
        });

        if (!message) {
          throw new Error('Message not found');
        }

        const parsedMessage = await this.parseMessage(message, folderPath);

        return {
          messages: [parsedMessage],
          latest: parsedMessage,
          hasUnread: parsedMessage.unread,
          totalReplies: 1,
          labels: [],
        };
      } finally {
        lock.release();
      }
    });
  }

  public async create(data: IOutgoingMessage): Promise<{ id?: string | null }> {
    const transporter = await this.getSmtpTransporter();
    const { email: fromEmail } = this.parseCredentials();

    const { html: processedMessage, inlineImages } = await sanitizeTipTapHtml(data.message);

    const attachments: any[] = [];

    for (const image of inlineImages) {
      attachments.push({
        filename: image.cid,
        content: Buffer.from(image.data, 'base64'),
        contentType: image.mimeType,
        cid: image.cid,
        contentDisposition: 'inline',
      });
    }

    if (data.attachments?.length > 0) {
      for (const file of data.attachments) {
        attachments.push({
          filename: file.name,
          content: Buffer.from(file.base64, 'base64'),
          contentType: file.type,
        });
      }
    }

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

    // Append to Sent folder
    await this.withImapClient('create-sent-copy', async (client) => {
      const msg = createMimeMessage();
      msg.setSender(data.fromEmail || fromEmail);
      msg.setTo(data.to.map(r => ({ addr: r.email, name: r.name })));
      if (data.cc?.length) msg.setCc(data.cc.map(r => ({ addr: r.email, name: r.name })));
      if (data.bcc?.length) msg.setBcc(data.bcc.map(r => ({ addr: r.email, name: r.name })));
      msg.setSubject(data.subject);
      msg.addMessage({ contentType: 'text/html', data: processedMessage || '' });
      
      if (inlineImages.length > 0) {
        for (const image of inlineImages) {
          msg.addAttachment({
            inline: true,
            filename: image.cid,
            contentType: image.mimeType,
            data: image.data,
          });
        }
      }

      if (data.attachments?.length > 0) {
        for (const attachment of data.attachments) {
          msg.addAttachment({
            filename: attachment.name,
            contentType: attachment.type || 'application/octet-stream',
            data: attachment.base64,
          });
        }
      }

      if (info.messageId) msg.setHeader('Message-Id', info.messageId);
      msg.setHeader('Date', new Date().toUTCString());

      const sentFolder = this.getFolderPath('sent');
      const lock = await client.getMailboxLock(sentFolder);
      try {
        await client.append(sentFolder, Buffer.from(msg.asRaw()), ['\\Seen']);
      } finally {
        lock.release();
      }
    });

    return { id: info.messageId };
  }

  public async getUserLabels(): Promise<Label[]> {
    return this.withImapClient('getUserLabels', async (client) => {
      const folders = await client.list();

      return folders.map((folder) => ({
        id: folder.path,
        name: folder.name,
        type: folder.flags.has('\\Noselect') ? 'system' : 'user',
        color: { backgroundColor: '', textColor: '' },
      }));
    });
  }

  // Helper method to parse IMAP message
  private async parseMessage(message: any, folderPath: string): Promise<ParsedMessage> {
    const envelope = message.envelope;
    const parsedBody: any = { text: '', html: '', attachments: [] };
    
    if (message.source) {
      try {
        const parser = new PostalMime();
        const parsed = await parser.parse(message.source.toString());
        parsedBody.html = parsed.html || '';
        parsedBody.text = parsed.text || '';
        parsedBody.attachments = parsed.attachments || [];
      } catch (err) {
        console.error('[IMAP] Failed to parse message:', err);
      }
    }

    return {
      id: message.uid.toString(),
      threadId: message.uid.toString(),
      title: envelope?.subject || '(no subject)',
      from: envelope?.from?.map((f: any) => ({ 
        email: f.address || '', 
        name: f.name || '' 
      })) || [],
      to: envelope?.to?.map((t: any) => ({ 
        email: t.address || '', 
        name: t.name || '' 
      })) || [],
      cc: envelope?.cc?.map((c: any) => ({ 
        email: c.address || '', 
        name: c.name || '' 
      })) || [],
      bcc: [],
      replyTo: envelope?.replyTo?.[0]?.address || '',
      date: new Date(envelope?.date || Date.now()),
      snippet: parsedBody.text?.substring(0, 200) || '',
      body: parsedBody.text || '',
      processedHtml: parsedBody.html || '',
      blobUrl: '',
      unread: !message.flags?.includes('\\Seen'),
      isDraft: message.flags?.includes('\\Draft') || folderPath.toLowerCase().includes('draft'),
      attachments: parsedBody.attachments.map((a: any) => ({
        filename: a.filename || 'unknown',
        mimeType: a.mimeType || 'application/octet-stream',
        size: a.content?.byteLength || 0,
        attachmentId: a.id || 'unknown',
        headers: [],
        body: '',
      })),
      labels: message.flags?.map((f: string) => ({ id: f, name: f })) || [],
      tags: [],
      references: '',
      inReplyTo: '',
      messageId: envelope?.messageId || '',
    };
  }
}