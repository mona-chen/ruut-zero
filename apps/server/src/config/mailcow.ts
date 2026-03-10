/**
 * Mailcow/IMAP Configuration
 * Reads from environment variables for flexible mail server configuration
 */

export interface ImapConfig {
  host: string;
  port: number;
  tls: boolean;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  requireTls: boolean;
}

/**
 * Get IMAP configuration
 * Lazily loads from environment variables to avoid issues with module-level env access
 */
export function getImapConfig(): ImapConfig {
  return {
    host: process.env.IMAP_HOST || 'mail.ruut.chat',
    port: parseInt(process.env.IMAP_PORT || '993'),
    tls: (process.env.IMAP_SECURE || 'true') === 'true',
  };
}

/**
 * Get SMTP configuration
 * Lazily loads from environment variables to avoid issues with module-level env access
 */
export function getSmtpConfig(): SmtpConfig {
  return {
    host: process.env.SMTP_HOST || 'mail.ruut.chat',
    port: parseInt(process.env.SMTP_PORT || '587'),
    secure: (process.env.SMTP_SECURE || 'false') === 'true',
    requireTls: true,
  };
}

/**
 * Check if using custom mailcow configuration
 */
export function isMailcowConfigured(): boolean {
  return !!(process.env.IMAP_HOST && process.env.SMTP_HOST);
}
